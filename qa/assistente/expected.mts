/**
 * BCB adapter for the eval runner: resolves an `expected` spec from evals.json to concrete
 * values, so expected numbers follow data updates.
 *   source "sql"                     args [sql]                                  over the curated tables (same data the assistant sees)
 *   source "computeIndex"            args [indexKey, quarter|"latest", segments, name?]
 *   source "computeIfdataVariable"   args [report, variableKey, quarter|"latest", {annualized, materiality}, name?]
 * pick "value" takes the first numeric cell (sql) or the row whose name matches args' `name` (lib sources);
 * pick "top10"/"bottom10" sorts (name, value) rows descending/ascending and keeps 10.
 * computeIndex with pick top10/bottom10 drops 3-sigma outliers (filterOutliers), like the assistant's default
 * ranking universe; pick "value" (a named institution) keeps every row.
 */
import { assistantConfig } from "@/assistente.config";
import { getSqlRunner } from "@/lib/assistente/sql";
import { computeIfdataVariable } from "@/lib/ifdata";
import { computeIndex, filterOutliers } from "@/lib/indices";

type Spec = { source: string; args: unknown[]; pick: "top10" | "bottom10" | "value" };
type Pair = { name: string; value: number };
type Resolved = { kind: "value"; value: number } | { kind: "list"; items: Pair[] };

let runnerPromise: ReturnType<typeof getSqlRunner> | undefined;
const sql = async (q: string) => (await (runnerPromise ??= getSqlRunner(assistantConfig.tables))).runQuery(q);

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

async function quarter(q: unknown): Promise<number> {
  if (q !== "latest") return Number(q);
  const r = await sql("SELECT max(trimestre) FROM fatos_if WHERE fonte = 'balanco'");
  return Number(r.rows[0][0]);
}

/** Spellings the assistant may use instead of the fatos_if short name ("A|B" = alternatives for the scorer). */
const ALIASES: Record<string, string> = { BB: "BB|Banco do Brasil" };

function finish(pairs: Pair[], pick: Spec["pick"], name?: unknown): Resolved {
  if (pick === "value") {
    const hit = pairs.find((p) => norm(p.name) === norm(String(name ?? "")));
    return { kind: "value", value: hit ? hit.value : NaN };
  }
  const sorted = [...pairs].sort((a, b) => (pick === "top10" ? b.value - a.value : a.value - b.value));
  return { kind: "list", items: sorted.slice(0, 10).map((p) => ({ ...p, name: ALIASES[p.name] ?? p.name })) };
}

export async function resolveExpected(spec: Spec): Promise<Resolved> {
  const { source, args, pick } = spec;
  if (source === "sql") {
    const r = await sql(String(args[0]));
    if (pick === "value") return { kind: "value", value: Number(r.rows[0]?.find((c) => c !== null && Number.isFinite(Number(c)))) };
    return finish(r.rows.map((row) => ({ name: String(row[0]), value: Number(row[1]) })), pick);
  }
  if (source === "computeIndex") {
    const rows = await computeIndex(String(args[0]), await quarter(args[1]), (args[2] as string[]) ?? []);
    if (!rows) throw new Error(`unknown index ${args[0]}`);
    // pl_ajustado is an R$ size metric: the assistant does not apply NOT outlier to it.
    const universe = pick === "value" || args[0] === "pl_ajustado" ? rows : filterOutliers(rows);
    return finish(universe.map((x) => ({ name: x.NomeReduzido, value: x.value })), pick, args[3]);
  }
  if (source === "computeIfdataVariable") {
    const rows = await computeIfdataVariable(Number(args[0]), String(args[1]), await quarter(args[2]), args[3] as { annualized: boolean; materiality: boolean });
    if (!rows) throw new Error(`unknown variable ${args[1]}`);
    return finish(rows.map((x) => ({ name: x.NomeReduzido, value: x.Saldo })), pick, args[4]);
  }
  throw new Error(`unknown source ${source}`);
}

export async function closeExpected() {
  // The runner holds no handles that outlive the process; nothing to release.
}
