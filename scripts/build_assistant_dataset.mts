/**
 * Build the curated dataset the data assistant queries with DuckDB:
 *   data/assistente/fatos_if.parquet  — one row per institution x quarter x metric
 *   data/assistente/taxas.parquet     — every interest-rate file, unified
 *   data/assistente/metricas.parquet  — metric catalogue (units, formulas, quarters)
 *
 * Facts are computed through the same lib functions the screens use, so the
 * numbers match what the app shows. Run after scripts/prefetch_data.py:
 *   npm run build:assistente
 */
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import {
  buildCreditInstitutionTable,
  buildInstitutionTable,
  dreAnnualWindow,
  getMaterialCodes,
} from "@/lib/data";
import { computeIfdataVariable } from "@/lib/ifdata";
import { computeIndex, outlierBounds } from "@/lib/indices";
import {
  INDICES,
  MODULO1_VARS,
  MODULO2_VARS,
  MODULO3_VARS,
  MODULO4_VARS,
  MODULO6_VARS,
  RELATORIO_CREDITO_GEO,
  RELATORIO_CREDITO_PF,
  RELATORIO_CREDITO_PJ,
  RELATORIO_RESULTADO,
  TIPO_PRUDENCIAL,
} from "@/lib/constants";
import type { InstitutionRow } from "@/lib/types";

const DATA = path.join(process.cwd(), "data").split(path.sep).join("/");
const OUT = `${DATA}/assistente`;

type Fonte = "balanco" | "credito";
type Fact = {
  fonte: Fonte;
  cod_inst: string;
  nome: string;
  nome_completo: string;
  segmento: string;
  material: boolean;
  outlier: boolean;
  trimestre: number;
  metrica: string;
  valor: number;
};
type Metrica = {
  metrica: string;
  fonte: Fonte;
  rotulo: string;
  unidade: "BRL" | "pct" | "fracao";
  formula: string;
  relatorio: string;
  descricao: string;
};

// Indices built on annualized DRE figures (see lib/indices.ts). They need the
// full 12-month window of published DRE files, like the MODULO2 variables.
const DRE_INDICES = new Set([
  "resultado_intermediacao_pct",
  "despesa_captacao_pct",
  "roa",
  "eficiencia",
]);

// Reports each index reads (see lib/indices.ts).
const INDEX_REPORTS: Record<string, string> = {
  credito_pct_ativos: "1 (Resumo)",
  provisoes_pct_carteira: "2 (Ativo)",
  basileia: "1 (Resumo)",
  alavancagem: "1 (Resumo)",
  pl_ajustado: "1 (Resumo)",
  resultado_intermediacao_pct: "1 (Resumo), 4 (Demonstração de Resultado)",
  despesa_captacao_pct: "1 (Resumo), 4 (Demonstração de Resultado)",
  roa: "1 (Resumo), 4 (Demonstração de Resultado)",
  eficiencia: "4 (Demonstração de Resultado)",
};

const MATERIAL_RULE =
  "material = instituição passa no filtro de materialidade das telas (Ativo Total >= R$ 100 mi e PL >= R$ 20 mi); as telas mostram só as materiais.";
const CREDIT_NOTE =
  "Saldo em R$ (reais) da carteira, conglomerado prudencial (IF.data, tipo 1009). As telas de crédito não aplicam materialidade: material é sempre true. cod_inst é o código do cadastro de crédito, diferente do cadastro de balanço; não cruze cod_inst entre fontes.";

function quartersOf(re: RegExp): number[] {
  return readdirSync(DATA)
    .map((f) => re.exec(f)?.[1])
    .filter((q): q is string => Boolean(q))
    .map(Number)
    .sort((a, b) => a - b);
}

/** True when every published DRE file of the 12-month window exists. */
function hasDreWindow(quarter: number): boolean {
  return dreAnnualWindow(quarter).every((t) =>
    existsSync(`${DATA}/valores_${t.anomes}_t${TIPO_PRUDENCIAL}_r${RELATORIO_RESULTADO}.parquet`)
  );
}

/** Run one computation; a failure or null skips that metric/quarter. */
async function attempt<T>(label: string, fn: () => Promise<T | null>): Promise<T | null> {
  try {
    const out = await fn();
    if (out === null) console.log(`  skip ${label}: no result`);
    return out;
  } catch (err) {
    console.log(`  skip ${label}: ${(err as Error).message}`);
    return null;
  }
}

const facts: Fact[] = [];
const metricas: Metrica[] = [];

function pushRows(
  rows: InstitutionRow[],
  fonte: Fonte,
  trimestre: number,
  metrica: string,
  isMaterial: (code: string) => boolean
) {
  for (const r of rows) {
    if (r.Saldo === 0) continue;
    const code = String(r.CodInst);
    facts.push({
      fonte,
      cod_inst: code,
      nome: r.NomeReduzido,
      nome_completo: r.NomeDisplay,
      segmento: r.Segmento,
      material: isMaterial(code),
      outlier: false,
      trimestre,
      metrica,
      valor: r.Saldo,
    });
  }
}

// ── Balance-sheet facts (OData registry, CNPJ8 / "C..." codes) ──
const balanceQuarters = quartersOf(/^cadastro_(\d{6})\.parquet$/);
for (const q of balanceQuarters) {
  console.log(`balanco ${q}`);
  const institutions = await buildInstitutionTable(q);
  const byCode = new Map(institutions.map((i) => [String(i.CodInst), i]));
  const materialCodes = await getMaterialCodes(q, institutions);
  // Without a Resumo the screens skip the materiality filter, i.e. show all.
  const materialSet = materialCodes === null ? null : new Set([...materialCodes].map(String));
  const isMaterial = (code: string) => materialSet === null || materialSet.has(code);
  const dreOk = hasDreWindow(q);
  if (!dreOk) console.log(`  incomplete DRE window: skipping annualized metrics`);

  for (const [vars, annualized] of [
    [MODULO1_VARS, false],
    [MODULO2_VARS, true],
  ] as const) {
    if (annualized && !dreOk) continue;
    for (const v of vars) {
      const rows = await attempt(`${v.key} ${q}`, () =>
        computeIfdataVariable(v.relatorio, v.key, q, { annualized, materiality: false })
      );
      if (rows) pushRows(rows, "balanco", q, v.key, isMaterial);
    }
  }

  for (const idx of INDICES) {
    if (DRE_INDICES.has(idx.key) && !dreOk) continue;
    const rows = await attempt(`${idx.key} ${q}`, () => computeIndex(idx.key, q, []));
    if (!rows) continue;
    // Kept exactly as computeIndex returns them (no zero or outlier filter);
    // outlier flags the rows the screens hide (outside mean +/- 3 sigma over
    // all rows of this metric and quarter).
    const bounds = outlierBounds(rows);
    for (const r of rows) {
      const code = String(r.CodInst);
      facts.push({
        fonte: "balanco",
        cod_inst: code,
        nome: r.NomeReduzido,
        nome_completo: byCode.get(code)?.NomeDisplay ?? r.NomeReduzido,
        segmento: r.Segmento,
        material: isMaterial(code),
        outlier: bounds !== null && (r.value < bounds.lower || r.value > bounds.upper),
        trimestre: q,
        metrica: idx.key,
        valor: r.value,
      });
    }
  }
}

// ── Credit facts (internal-API registry, prudential codes) ──
const creditQuarters = quartersOf(/^cadastro_credito_(\d{6})\.parquet$/);
const creditModules = [
  [RELATORIO_CREDITO_PF, MODULO3_VARS],
  [RELATORIO_CREDITO_PJ, MODULO4_VARS],
  [RELATORIO_CREDITO_GEO, MODULO6_VARS],
] as const;
for (const q of creditQuarters) {
  console.log(`credito ${q}`);
  if ((await buildCreditInstitutionTable(q)).length === 0) continue;
  for (const [report, vars] of creditModules) {
    for (const v of vars) {
      const rows = await attempt(`${v.key} ${q}`, () =>
        computeIfdataVariable(report, v.key, q, { annualized: false, materiality: false })
      );
      if (rows) pushRows(rows, "credito", q, v.key, () => true);
    }
  }
}

// ── Metric catalogue ──
for (const v of MODULO1_VARS) {
  metricas.push({
    metrica: v.key,
    fonte: "balanco",
    rotulo: v.label,
    unidade: "BRL",
    formula: `IF.data, coluna "${v.nomeColuna}"`,
    relatorio: "1 (Resumo)",
    descricao: `${v.description}. Saldo em R$ (reais) no fim do trimestre, conglomerado prudencial (IF.data tipo 1), como na tela Ativos e Passivos. ${MATERIAL_RULE}`,
  });
}
for (const v of MODULO2_VARS) {
  metricas.push({
    metrica: v.key,
    fonte: "balanco",
    rotulo: v.label,
    unidade: "BRL",
    formula: `IF.data, coluna "${v.nomeColuna.replace(/\s*\n/g, " ")}", acumulado em 12 meses`,
    relatorio: "4 (Demonstração de Resultado)",
    descricao: `${v.description}. Valor anualizado (últimos 12 meses) em R$ (reais), como na tela Resultado: combina os balancetes semestrais publicados. Trimestres sem a janela completa de 12 meses ficam de fora. ${MATERIAL_RULE}`,
  });
}
for (const [report, vars] of creditModules) {
  const relatorio =
    report === RELATORIO_CREDITO_PF
      ? "11 (Carteira de crédito PF)"
      : report === RELATORIO_CREDITO_PJ
        ? "13 (Carteira de crédito PJ)"
        : "9 (Carteira de crédito por região)";
  for (const v of vars) {
    const coluna = "grupo" in v ? `grupo "${v.grupo}"` : `coluna "${v.nomeColuna}"`;
    metricas.push({
      metrica: v.key,
      fonte: "credito",
      rotulo: v.label,
      unidade: "BRL",
      formula: `IF.data, ${coluna}`,
      relatorio,
      descricao: `${v.description}. ${CREDIT_NOTE}`,
    });
  }
}
for (const idx of INDICES) {
  const isBRL = idx.key === "pl_ajustado";
  let unitNote = isBRL
    ? "Valor em R$ (reais)."
    : "Em pontos percentuais: 14.77 significa 14,77%.";
  if (idx.key === "basileia") {
    unitNote += " O Resumo publica a razão como fração (0,1477); aqui ela vem multiplicada por 100, como na tela.";
  }
  const dreNote = DRE_INDICES.has(idx.key)
    ? " Usa valores da DRE anualizados (12 meses); trimestres sem a janela completa ficam de fora."
    : "";
  // provisoes_pct_carteira loops over the full registry in lib/indices.ts, but
  // its inputs are read for material institutions only, so it too ends up with
  // material rows only (verified: no material = false index rows).
  const universe =
    " Linhas só para instituições materiais (Ativo Total >= R$ 100 mi e PL >= R$ 20 mi), como na tela.";
  metricas.push({
    metrica: idx.key,
    fonte: "balanco",
    rotulo: idx.label,
    unidade: isBRL ? "BRL" : "pct",
    formula: idx.description,
    relatorio: INDEX_REPORTS[idx.key] ?? "",
    descricao: `${unitNote}${dreNote}${universe} Coluna outlier = true marca os valores além de 3 desvios-padrão da média (calculado sobre todas as instituições do trimestre), que a tela oculta; as linhas continuam na tabela.`,
  });
}

const quartersByMetric = new Map<string, Set<number>>();
for (const f of facts) {
  const set = quartersByMetric.get(f.metrica) ?? new Set<number>();
  set.add(f.trimestre);
  quartersByMetric.set(f.metrica, set);
}

// ── Write parquet ──
mkdirSync(OUT, { recursive: true });
const instance = await DuckDBInstance.create(":memory:");
const conn = await instance.connect();
try {
  await conn.run(`CREATE TABLE fatos_if (
    fonte VARCHAR, cod_inst VARCHAR, nome VARCHAR, nome_completo VARCHAR,
    segmento VARCHAR, material BOOLEAN, outlier BOOLEAN, trimestre INTEGER, metrica VARCHAR, valor DOUBLE)`);
  const fa = await conn.createAppender("fatos_if");
  for (const f of facts) {
    fa.appendVarchar(f.fonte);
    fa.appendVarchar(f.cod_inst);
    fa.appendVarchar(f.nome);
    fa.appendVarchar(f.nome_completo);
    fa.appendVarchar(f.segmento);
    fa.appendBoolean(f.material);
    fa.appendBoolean(f.outlier);
    fa.appendInteger(f.trimestre);
    fa.appendVarchar(f.metrica);
    fa.appendDouble(f.valor);
    fa.endRow();
  }
  fa.flushSync();
  fa.closeSync();

  await conn.run(`CREATE TABLE metricas (
    metrica VARCHAR, fonte VARCHAR, rotulo VARCHAR, unidade VARCHAR, formula VARCHAR,
    relatorio VARCHAR, descricao VARCHAR, trimestres_disponiveis VARCHAR)`);
  const ma = await conn.createAppender("metricas");
  for (const m of metricas) {
    const quarters = [...(quartersByMetric.get(m.metrica) ?? [])].sort((a, b) => a - b);
    ma.appendVarchar(m.metrica);
    ma.appendVarchar(m.fonte);
    ma.appendVarchar(m.rotulo);
    ma.appendVarchar(m.unidade);
    ma.appendVarchar(m.formula);
    ma.appendVarchar(m.relatorio);
    ma.appendVarchar(m.descricao);
    ma.appendVarchar(quarters.join(","));
    ma.endRow();
  }
  ma.flushSync();
  ma.closeSync();

  const parquet = "(FORMAT parquet, COMPRESSION zstd)";
  await conn.run(
    `COPY (SELECT * FROM fatos_if ORDER BY fonte, metrica, trimestre, cod_inst)
     TO '${OUT}/fatos_if.parquet' ${parquet}`
  );
  await conn.run(`COPY (SELECT * FROM metricas ORDER BY fonte, metrica) TO '${OUT}/metricas.parquet' ${parquet}`);

  // Rates straight from the source files: slug and frequency from the file
  // name; monthly files only carry anoMes, so the period is that whole month.
  await conn.run(`COPY (
    WITH src AS (
      SELECT *,
        regexp_extract(filename, 'taxas_([dm])_(.+)\\.parquet$', 1) AS freq,
        regexp_extract(filename, 'taxas_([dm])_(.+)\\.parquet$', 2) AS slug
      FROM read_parquet('${DATA}/taxas_*.parquet', union_by_name=true, filename=true)
    )
    SELECT
      CASE freq WHEN 'd' THEN 'semanal' ELSE 'mensal' END AS frequencia,
      CASE freq WHEN 'd' THEN CAST(InicioPeriodo AS DATE) ELSE CAST(anoMes || '-01' AS DATE) END AS inicio,
      CASE freq WHEN 'd' THEN CAST(FimPeriodo AS DATE) ELSE last_day(CAST(anoMes || '-01' AS DATE)) END AS fim,
      CASE Segmento WHEN 'PESSOA FÍSICA' THEN 'PF' WHEN 'PESSOA JURÍDICA' THEN 'PJ' END AS segmento,
      Modalidade AS modalidade,
      slug AS modalidade_slug,
      CAST(Posicao AS INTEGER) AS posicao,
      InstituicaoFinanceira AS instituicao,
      cnpj8,
      TaxaJurosAoMes AS taxa_mes,
      TaxaJurosAoAno AS taxa_ano
    FROM src
    ORDER BY frequencia, modalidade_slug, inicio, segmento, posicao
  ) TO '${OUT}/taxas.parquet' ${parquet}`);

  for (const name of ["fatos_if", "taxas", "metricas"]) {
    const file = `${OUT}/${name}.parquet`;
    const n = (await conn.runAndReadAll(`SELECT count(*)::DOUBLE AS n FROM read_parquet('${file}')`))
      .getRowObjectsJS()[0].n;
    const mb = (statSync(file).size / 1024 / 1024).toFixed(2);
    console.log(`${name}.parquet: ${n} rows, ${mb} MB`);
  }
} finally {
  conn.closeSync();
  instance.closeSync();
}
