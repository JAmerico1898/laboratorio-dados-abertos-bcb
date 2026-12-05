import {
  buildInstitutionTable,
  extractVariable,
  extractVariableAnnualized,
  filterBySegments,
  filterMaterialInstitutions,
} from "@/lib/data";
import {
  RELATORIO_RESUMO,
  RELATORIO_ATIVO,
  RELATORIO_RESULTADO,
  INDICES,
  TIPO_PRUDENCIAL,
} from "@/lib/constants";
import type { InstitutionRow } from "@/lib/types";

export type IndexRow = {
  CodInst: number;
  NomeReduzido: string;
  Segmento: string;
  value: number;
};

/**
 * Bounds of the 3-sigma outlier filter the screens apply: mean +/- 3 times the
 * population standard deviation. Null for an empty list.
 */
export function outlierBounds(rows: IndexRow[]): { lower: number; upper: number } | null {
  if (rows.length === 0) return null;
  const values = rows.map((r) => r.value);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const stdDev = Math.sqrt(
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length
  );
  return { lower: mean - 3 * stdDev, upper: mean + 3 * stdDev };
}

/** Drops the rows outside outlierBounds, keeping the order. */
export function filterOutliers(rows: IndexRow[]): IndexRow[] {
  const bounds = outlierBounds(rows);
  if (!bounds) return rows;
  return rows.filter((r) => r.value >= bounds.lower && r.value <= bounds.upper);
}

/**
 * Compute one financial index for a quarter, before the 3-sigma outlier
 * filter and sorting. Returns null for an unknown index key.
 * Reads from multiple reports and computes derived ratios.
 *
 * Ported from pages/modulo_7_indices.py
 */
export async function computeIndex(
  indexKey: string,
  quarter: number,
  segments: string[]
): Promise<IndexRow[] | null> {
  const indexDef = INDICES.find((i) => i.key === indexKey);
  if (!indexDef) return null;

  // Ratios start from the same material universe as the treemap modules;
  // otherwise micro-entities dominate the distribution and the medians.
  const institutions = await filterMaterialInstitutions(
    quarter,
    await buildInstitutionTable(quarter)
  );
  if (institutions.length === 0) return [];

  // Helper to get a variable from a report
  const getVar = async (
    nomeColuna: string,
    relatorio: number,
    tipo: number = TIPO_PRUDENCIAL
  ) => extractVariable(quarter, tipo, relatorio, nomeColuna, institutions);

  const getVarAnnualized = async (nomeColuna: string, relatorio: number) =>
    extractVariableAnnualized(quarter, relatorio, nomeColuna, institutions);

  // Convert array of InstitutionRow to Map<CodInst, Saldo>
  const toMap = (rows: InstitutionRow[]) =>
    new Map(rows.map((r) => [r.CodInst, r.Saldo]));

  let result: IndexRow[] = [];

  // Compute the requested index
  switch (indexKey) {
    case "basileia": {
      // The Resumo (tipo=1) carries the Prudencial Basel ratio directly, as a
      // fraction (0.1477); the other "pct" indices are already in percentage
      // points, so scale to match.
      const data = filterBySegments(
        await getVar("Índice de Basileia", RELATORIO_RESUMO),
        segments
      );
      result = data.map((d) => ({
        CodInst: d.CodInst,
        NomeReduzido: d.NomeReduzido,
        Segmento: d.Segmento,
        value: d.Saldo * 100,
      }));
      break;
    }

    case "credito_pct_ativos": {
      const credito = toMap(await getVar("Carteira de Crédito", RELATORIO_RESUMO));
      const ativo = toMap(await getVar("Ativo Total", RELATORIO_RESUMO));
      result = computeRatio(credito, ativo, institutions, segments, 100);
      break;
    }

    case "provisoes_pct_carteira": {
      // Provisões = Perda Esperada (e2) + Perda Esperada (g2) from Ativo report
      // Denominator = Valor Contábil Bruto (e1) + (g1) from Ativo report. The
      // totals (e) and (g) are net of Perda Esperada, so using them lets the
      // ratio exceed 100% for heavily provisioned portfolios.
      const perdaE2 = toMap(await getVar("Perda Esperada \n(e2)", RELATORIO_ATIVO));
      const perdaG2 = toMap(await getVar("Perda Esperada \n(g2)", RELATORIO_ATIVO));
      const opCredE = toMap(await getVar("Valor Contábil Bruto \n(e1)", RELATORIO_ATIVO));
      const opCredG = toMap(await getVar("Valor Contábil Bruto \n(g1)", RELATORIO_ATIVO));

      // Sum numerator and denominator per institution
      const instBase = await buildInstitutionTable(quarter);
      const instMap = new Map(instBase.map((i) => [i.CodInst, i]));
      result = [];
      for (const [codInst, inst] of instMap) {
        const num = Math.abs(perdaE2.get(codInst) ?? 0) + Math.abs(perdaG2.get(codInst) ?? 0);
        const den = Math.abs(opCredE.get(codInst) ?? 0) + Math.abs(opCredG.get(codInst) ?? 0);
        if (den === 0) continue;
        const value = (num / den) * 100;
        if (!isFinite(value)) continue;
        if (segments.length > 0 && !segments.includes(inst.Segmento)) continue;
        result.push({
          CodInst: codInst,
          NomeReduzido: inst.NomeReduzido,
          Segmento: inst.Segmento,
          value,
        });
      }
      break;
    }

    case "alavancagem": {
      const pl = toMap(await getVar("Patrimônio Líquido", RELATORIO_RESUMO));
      const ativo = toMap(await getVar("Ativo Total", RELATORIO_RESUMO));
      result = computeRatio(pl, ativo, institutions, segments, 100);
      break;
    }

    case "pl_ajustado": {
      const data = await getVar("Patrimônio Líquido", RELATORIO_RESUMO);
      const filtered = filterBySegments(data, segments);
      result = filtered.map((d) => ({
        CodInst: d.CodInst,
        NomeReduzido: d.NomeReduzido,
        Segmento: d.Segmento,
        value: d.Saldo,
      }));
      break;
    }

    case "resultado_intermediacao_pct": {
      const resultIntermed = toMap(
        await getVarAnnualized(
          "Resultado de Intermediação Financeira \n(c) = (a) + (b)",
          RELATORIO_RESULTADO
        )
      );
      const credito = toMap(await getVar("Carteira de Crédito", RELATORIO_RESUMO));
      result = computeRatio(resultIntermed, credito, institutions, segments, 100);
      break;
    }

    case "despesa_captacao_pct": {
      const despCaptacao = toMap(
        await getVarAnnualized("Despesas de Captações \n(g)", RELATORIO_RESULTADO)
      );
      const captacoes = toMap(await getVar("Captações", RELATORIO_RESUMO));
      result = computeRatio(despCaptacao, captacoes, institutions, segments, 100);
      break;
    }

    case "roa": {
      const lucro = toMap(
        await getVarAnnualized(
          "Lucro Líquido \n(j) = (g) + (h) + (i)",
          RELATORIO_RESULTADO
        )
      );
      const ativo = toMap(await getVar("Ativo Total", RELATORIO_RESUMO));
      result = computeRatio(lucro, ativo, institutions, segments, 100);
      break;
    }

    case "eficiencia": {
      // Cobertura das despesas de estrutura pelas rendas de serviços:
      // (Rendas de Serviços + Tarifas) / (Despesas de Pessoal + Administrativas).
      const despPessoal = toMap(
        await getVarAnnualized("Despesas de Pessoal \n(d3)", RELATORIO_RESULTADO)
      );
      const despAdmin = toMap(
        await getVarAnnualized("Despesas Administrativas \n(d4)", RELATORIO_RESULTADO)
      );
      const rendServicos = toMap(
        await getVarAnnualized(
          "Outras Rendas de Prestação de Serviços \n(n)",
          RELATORIO_RESULTADO
        )
      );
      const rendTarifas = toMap(
        await getVarAnnualized("Rendas de Tarifas Bancárias \n(d2)", RELATORIO_RESULTADO)
      );

      const numerator = new Map<number, number>();
      const denominator = new Map<number, number>();
      for (const inst of institutions) {
        numerator.set(
          inst.CodInst,
          Math.abs(rendServicos.get(inst.CodInst) ?? 0) +
            Math.abs(rendTarifas.get(inst.CodInst) ?? 0)
        );
        denominator.set(
          inst.CodInst,
          Math.abs(despPessoal.get(inst.CodInst) ?? 0) +
            Math.abs(despAdmin.get(inst.CodInst) ?? 0)
        );
      }
      result = computeRatio(numerator, denominator, institutions, segments, 100);
      break;
    }
  }

  return result;
}

// Helper to compute numerator / denominator ratio
function computeRatio(
  numerator: Map<number, number>,
  denominator: Map<number, number>,
  institutions: { CodInst: number; NomeReduzido: string; Segmento: string }[],
  segments: string[],
  multiplier: number = 1
) {
  const instMap = new Map(institutions.map((i) => [i.CodInst, i]));
  const result: IndexRow[] = [];

  for (const [codInst, num] of numerator) {
    const den = denominator.get(codInst);
    if (!den || den === 0) continue;
    const value = (num / den) * multiplier;
    if (!isFinite(value)) continue;

    const inst = instMap.get(codInst);
    if (!inst) continue;
    if (segments.length > 0 && !segments.includes(inst.Segmento)) continue;

    result.push({
      CodInst: codInst,
      NomeReduzido: inst.NomeReduzido,
      Segmento: inst.Segmento,
      value,
    });
  }

  return result;
}
