import {
  buildInstitutionTable,
  buildCreditInstitutionTable,
  extractVariable,
  extractVariableAnnualized,
  extractCreditVariable,
  applyMaterialityFilter,
} from "@/lib/data";
import {
  VAR_KEY_MAP,
  MODULO3_VARS,
  MODULO4_VARS,
  MODULO6_VARS,
  RELATORIO_CREDITO_PF,
  RELATORIO_CREDITO_PJ,
  RELATORIO_CREDITO_GEO,
  TIPO_PRUDENCIAL,
  TIPO_CREDITO,
} from "@/lib/constants";
import type { InstitutionRow } from "@/lib/types";

/**
 * Extract one IF.data variable for a quarter. No segment filtering, no
 * sorting. Returns null for an unknown variable. An empty institution
 * registry yields an empty array.
 */
export async function computeIfdataVariable(
  report: number,
  variableKey: string,
  quarter: number,
  opts: { annualized: boolean; materiality: boolean }
): Promise<InstitutionRow[] | null> {
  const isCredit =
    report === RELATORIO_CREDITO_PF ||
    report === RELATORIO_CREDITO_PJ ||
    report === RELATORIO_CREDITO_GEO;

  // Credit reports use the IF.data internal API's prudential-coded registry
  // (tipo=1009); the balance-sheet reports use the OData registry (CNPJ8).
  const institutions = isCredit
    ? await buildCreditInstitutionTable(quarter)
    : await buildInstitutionTable(quarter);
  if (institutions.length === 0) return [];

  let data: InstitutionRow[];

  // Credit reports use a different extraction pattern.
  // Note: credit reports (Geo/PF/PJ) only exist at tipo=1 in IF.data.
  if (report === RELATORIO_CREDITO_PF) {
    const varDef = MODULO3_VARS.find((v) => v.key === variableKey);
    if (!varDef) return null;
    data = await extractCreditVariable(quarter, TIPO_CREDITO, report, varDef.grupo, institutions);
  } else if (report === RELATORIO_CREDITO_PJ) {
    const varDef = MODULO4_VARS.find((v) => v.key === variableKey);
    if (!varDef) return null;
    data = await extractCreditVariable(quarter, TIPO_CREDITO, report, varDef.grupo, institutions);
  } else if (report === RELATORIO_CREDITO_GEO) {
    const varDef = MODULO6_VARS.find((v) => v.key === variableKey);
    if (!varDef) return null;
    data = await extractVariable(quarter, TIPO_CREDITO, report, varDef.nomeColuna, institutions);
  } else {
    // Standard reports (1, 2, 3, 4)
    const nomeColuna = VAR_KEY_MAP[variableKey];
    if (!nomeColuna) return null;

    if (opts.annualized) {
      data = await extractVariableAnnualized(quarter, report, nomeColuna, institutions);
    } else {
      data = await extractVariable(quarter, TIPO_PRUDENCIAL, report, nomeColuna, institutions);
    }
  }

  // Materiality filter reads the consolidated Resumo (balance-sheet, CNPJ8) and
  // only applies to those reports; credit uses prudential codes, so skip it.
  if (opts.materiality && !isCredit) {
    data = await applyMaterialityFilter(data, quarter, institutions);
  }

  return data;
}
