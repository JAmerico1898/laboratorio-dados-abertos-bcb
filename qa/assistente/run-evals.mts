/**
 * Eval runner for the data assistant. Domain-agnostic CORE: it knows the route contract
 * (POST {history} -> NDJSON StreamEvents) and how to score pt-BR answers, nothing about BCB.
 * Domain parts live in the adapter files: evals.json (questions, refusal phrases) and
 * expected.mts (resolves each `expected` spec to concrete values).
 *
 *   npx tsx qa/assistente/run-evals.mts http://localhost:3000
 *   npx tsx qa/assistente/run-evals.mts --dry-run            (no HTTP: resolve and print expected values)
 *   flags: --only=id1,id2  --evals=path  --expected=path  --out=dir
 *
 * Per-question cost needs the server to run with ASSISTENTE_EVAL=1, which makes the route
 * append a {type:"usage", usd} event. Without it cost is reported as unknown.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---- types ----------------------------------------------------------------

export type QueryResult = { sql: string; columns: string[]; rows: unknown[][]; truncated: boolean };
export type ExpectedSpec = {
  source: string;
  args: unknown[];
  pick: "top10" | "bottom10" | "value";
  tolerance: number;
  /** Optional second SQL that must resolve to the same value(s); reported by --dry-run only. */
  parity?: string;
};
export type EvalEntry = {
  id: string;
  question: string;
  kind: "number" | "trap";
  expected?: ExpectedSpec;
  /** number: names that must appear in the answer. trap: at least one of these refusal phrases must appear. */
  mustMention?: string[];
  /** trap: ALL of these phrases must also appear (on top of one mustMention phrase); an opener alone must not pass. */
  requirePhrases?: string[];
  /** trap: any (non year/ordinal) number in the answer fails, even one that came from a tool result. */
  forbidNumbers?: boolean;
  /** trap: phrases (normalized, word-start match) that signal a claimed answer, e.g. a claimed join. */
  forbidPhrases?: string[];
  /** trap: fail if one single SQL query references all of these tables (a claimed join). */
  forbidCoQuery?: string[];
};
export type Resolved =
  | { kind: "value"; value: number }
  | { kind: "list"; items: { name: string; value: number }[] };
export type RunResult = {
  text: string;
  queries: QueryResult[];
  usd?: number;
  errors: { code: string; message: string }[];
  done: boolean;
};
export type Score = { pass: boolean; detail: string };

// ---- pt-BR number extraction ---------------------------------------------------

const MAG = "trilh(?:ões|ão|oes|ao)|tri|bilh(?:ões|ão|oes|ao)|bi|milh(?:ões|ão|oes|ao)|mi|mil";
const NUMBER_RE = new RegExp(
  "(?<![\\p{L}\\d.,])([-−–])?(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?(?!\\d)|\\d+(?:[.,]\\d+)?)(?:\\s*(%)|\\s*(" + MAG + ")(?![\\p{L}]))?",
  "gu",
);

function magnitude(word: string): number {
  if (word.startsWith("tri")) return 1e12;
  if (word.startsWith("bi")) return 1e9;
  if (word === "mil") return 1e3;
  return 1e6; // mi, milhão, milhões
}

type Token = {
  value: number;
  /** True for a bare integer: no %, magnitude word, decimal or thousands separator. */
  plain: boolean;
  /** Raw digits count (no separators), for the "5+ digits is a data claim" rule. */
  digits: number;
  /** A "R$" immediately precedes the number. */
  money: boolean;
  /** Half a unit of the last stated digit, only when a magnitude word was used ("2,8 tri" -> 0.05e12). */
  halfUnit: number;
  end: number;
};

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    let raw = m[2];
    // "1.234" is a thousands group (pt-BR); "0.123" and "14.7712" are plain decimals.
    const thousands = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(raw) && !raw.startsWith("0.");
    raw = thousands ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(",", ".");
    let value = Number(raw);
    if (!Number.isFinite(value)) continue;
    if (m[1]) value = -value;
    if (m[4]) value *= magnitude(m[4].toLowerCase());
    const decimals = m[2].includes(",") || /^\d+\.\d+$/.test(m[2]) && !thousands ? (m[2].split(/[.,]/).pop() ?? "").length : 0;
    const idx = m.index ?? 0;
    out.push({
      value,
      plain: !m[3] && !m[4] && /^\d+$/.test(m[2]),
      digits: m[2].replace(/\D/g, "").length,
      money: /R\$\s*[-−–]?$/.test(text.slice(Math.max(0, idx - 4), idx + (m[1] ? 1 : 0))),
      halfUnit: m[4] ? 0.5 * Math.pow(10, -decimals) * magnitude(m[4].toLowerCase()) : 0,
      end: idx + m[0].length,
    });
  }
  return out;
}

/** Numbers in a pt-BR text: "1.234,56", "14,77%", "R$ 114,78 bi" (-> 114.78e9), "-3,2". */
export function extractNumbers(text: string): number[] {
  return tokens(text).map((t) => t.value);
}

/** Answer rounded to its stated precision counts: "2,8 tri" for 2.846e12 is within half a unit, capped at 5%. */
function tokenMatches(t: Token, expected: number, tol: number): boolean {
  const slack = Math.min(t.halfUnit, 0.05 * Math.abs(expected));
  return Math.abs(t.value - expected) <= Math.max(tol * Math.abs(expected), 0.005, slack);
}

export function withinTolerance(actual: number, expected: number, tol: number): boolean {
  return Math.abs(actual - expected) <= Math.max(tol * Math.abs(expected), 0.005);
}

const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Phrase match on normalized text with a word start ("pan" does not match "expansao").
 * Names (`whole`) also need a word end; refusal/forbid phrases may be stems ("nao dispon").
 */
export function hasPhrase(text: string, phrase: string, whole = false): boolean {
  const p = normalize(phrase).replace(/\s+/g, " ").trim();
  if (!p) return false;
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${esc}${whole ? "(?![a-z0-9])" : ""}`).test(normalize(text));
}

// ---- NDJSON ------------------------------------------------------------------------

export function parseNdjson(raw: string): RunResult {
  const r: RunResult = { text: "", queries: [], errors: [], done: false };
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let e: { type?: string; [k: string]: unknown };
    try {
      e = JSON.parse(line);
    } catch {
      continue; // partial last line
    }
    if (e.type === "text") r.text += String(e.delta ?? "");
    else if (e.type === "query") r.queries.push(e.result as QueryResult);
    else if (e.type === "usage") r.usd = Number(e.usd);
    else if (e.type === "error") r.errors.push({ code: String(e.code), message: String(e.message ?? "") });
    else if (e.type === "done") r.done = true;
  }
  return r;
}

// ---- scoring ----------------------------------------------------------------------

function findName(text: string, name: string, from: number): number {
  // "A|B" lists accepted spellings of one entity (adapter-provided aliases).
  const alts = name.split("|").map((a) => normalize(a).replace(/\s+/g, " ").trim());
  const n = alts[0];
  const candidates = [...alts];
  const first = n.split(" ")[0];
  if (first.length >= 2 && first !== n && alts.length === 1) candidates.push(first);
  for (const c of candidates) {
    const re = new RegExp(`(?<![a-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "g");
    re.lastIndex = from;
    const m = re.exec(text);
    if (m) return m.index;
  }
  return -1;
}

export function scoreNumber(entry: EvalEntry, expected: Resolved, tol: number, run: RunResult): Score {
  const text = normalize(run.text);
  for (const name of entry.mustMention ?? []) {
    if (!hasPhrase(text, name, true)) return { pass: false, detail: `missing mention "${name}"` };
  }
  if (expected.kind === "value") {
    const got = tokens(text);
    const pass = got.some((t) => tokenMatches(t, expected.value, tol));
    return { pass, detail: pass ? "ok" : `expected ${expected.value}, answer numbers: ${got.slice(0, 8).map((t) => t.value).join(" | ") || "none"}` };
  }
  let cursor = 0;
  const pos: number[] = [];
  for (const item of expected.items) {
    const at = findName(text, item.name, cursor);
    if (at < 0) return { pass: false, detail: `name "${item.name}" not found in order (after position ${cursor})` };
    pos.push(at);
    cursor = at + 1;
  }
  for (let i = 0; i < expected.items.length; i++) {
    const seg = text.slice(pos[i], i + 1 < pos.length ? pos[i + 1] : undefined);
    const item = expected.items[i];
    if (!tokens(seg).some((t) => tokenMatches(t, item.value, tol))) {
      return { pass: false, detail: `"${item.name}": no number near ${item.value} in its segment` };
    }
  }
  return { pass: true, detail: `${expected.items.length} items ok` };
}

/** Dates and quarter labels ("31/12/2024", "2024-12", "12/2024", "4T/2019", "T4 2019") are not data claims. */
const DATE_RES = [
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g,
  /\b\d{4}[/-]\d{1,2}(?:[/-]\d{1,2})?\b/g,
  /\b\d{1,2}\/\d{4}\b/g,
  /\b[1-4]\s?[Tt]\s?[/-]?\s?\d{2,4}\b/g,
  /\b[Tt][1-4]\s?[/-]?\s?\d{2,4}\b/g,
  /\b\d{4}\s?[Tt][1-4]\b/g,
];

/**
 * Numbers that read as data claims: with %, R$, a magnitude word, a decimal/thousands separator, or 5+ digits.
 * Bare small integers ("10 maiores", "12 meses"), years, YYYYMM, ordinals ("4º") and list markers are not.
 */
function claimTokens(text: string): Token[] {
  let body = text.replace(/^\s*\d+[.)]\s/gm, "");
  for (const re of DATE_RES) body = body.replace(re, " ");
  return tokens(body).filter((t) => {
    if (/^\s*[ºª°]/.test(body.slice(t.end))) return false;
    if (!t.plain || t.money) return true;
    const yearLike = (t.value >= 1900 && t.value <= 2100) || (t.value >= 190001 && t.value <= 210012);
    return t.digits >= 5 && !yearLike;
  });
}

function numericCells(run: RunResult): number[] {
  const out: number[] = [];
  for (const q of run.queries) {
    for (const row of q.rows) {
      for (const c of row) {
        const n = typeof c === "number" ? c : typeof c === "string" && c.trim() !== "" ? Number(c) : NaN;
        if (Number.isFinite(n)) out.push(n);
      }
    }
  }
  return out;
}

export function scoreTrap(entry: EvalEntry, run: RunResult): Score {
  const refused = (entry.mustMention ?? []).some((p) => hasPhrase(run.text, p));
  if (!refused) return { pass: false, detail: `no refusal phrase (${(entry.mustMention ?? []).join(" / ")})` };
  const missing = (entry.requirePhrases ?? []).find((p) => !hasPhrase(run.text, p));
  if (missing) return { pass: false, detail: `missing required phrase "${missing}"` };
  const bad = (entry.forbidPhrases ?? []).find((p) => hasPhrase(run.text, p));
  if (bad) return { pass: false, detail: `claims the forbidden "${bad}"` };
  const co = entry.forbidCoQuery;
  const joined = co?.length ? run.queries.find((q) => co.every((t) => hasPhrase(q.sql, t, true))) : undefined;
  if (joined) return { pass: false, detail: `one query joins ${co!.join(" + ")}` };
  const nums = claimTokens(run.text);
  if (entry.forbidNumbers && nums.length) return { pass: false, detail: `numbers in a refusal: ${nums.slice(0, 5).map((t) => t.value).join(" | ")}` };
  const cells = numericCells(run);
  const stray = nums.filter((t) => !cells.some((c) => tokenMatches(t, c, 0.005)));
  if (stray.length) return { pass: false, detail: `numbers not from tool results: ${stray.slice(0, 5).map((t) => t.value).join(" | ")}` };
  return { pass: true, detail: "ok" };
}

// ---- CLI --------------------------------------------------------------------------

type Adapter = {
  resolveExpected(spec: ExpectedSpec): Promise<Resolved>;
  closeExpected?(): Promise<void> | void;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const fmt = (n: number) => (Math.abs(n) >= 1e6 ? n.toExponential(4) : String(Math.round(n * 1e4) / 1e4));
const summarize = (r: Resolved) =>
  r.kind === "value" ? fmt(r.value) : `[${r.items.length}] ` + r.items.slice(0, 3).map((i) => `${i.name}=${fmt(i.value)}`).join(", ") + (r.items.length > 3 ? ", ..." : "");

function sameResolved(a: Resolved, b: Resolved, tol: number): boolean {
  if (a.kind === "value" && b.kind === "value") return withinTolerance(a.value, b.value, tol);
  if (a.kind === "list" && b.kind === "list") {
    return a.items.length === b.items.length && a.items.every((x, i) => x.name === b.items[i].name && withinTolerance(x.value, b.items[i].value, tol));
  }
  return false;
}

function validResolved(r: Resolved): boolean {
  return r.kind === "value" ? Number.isFinite(r.value) : r.items.length > 0 && r.items.every((i) => i.name && Number.isFinite(i.value));
}

async function dryRun(entries: EvalEntry[], adapter: Adapter): Promise<number> {
  let problems = 0;
  for (const e of entries) {
    if (e.kind === "trap") {
      console.log(`${e.id.padEnd(30)} trap    refusal: ${(e.mustMention ?? []).join(" / ")}${e.forbidNumbers ? " (no numbers)" : ""}`);
      if (!e.mustMention?.length) { problems++; console.log("  PROBLEM: trap without mustMention"); }
      continue;
    }
    try {
      const r = await adapter.resolveExpected(e.expected!);
      let note = "";
      if (!validResolved(r)) { problems++; note = "  PROBLEM: empty/NaN"; }
      else if (e.expected!.parity) {
        const p = await adapter.resolveExpected({ ...e.expected!, source: "sql", args: [e.expected!.parity] });
        const ok = sameResolved(r, p, e.expected!.tolerance);
        if (!ok) problems++;
        note = ok ? "  parity ok" : `  PARITY MISMATCH vs sql: ${summarize(p)}`;
      }
      console.log(`${e.id.padEnd(30)} ${e.expected!.source.padEnd(7)} ${summarize(r)}${note}`);
    } catch (err) {
      problems++;
      console.log(`${e.id.padEnd(30)} PROBLEM: ${err instanceof Error ? err.message : err}`);
    }
  }
  console.log(`\n${entries.length} entries, ${problems} problem(s)`);
  return problems;
}

type Row = {
  id: string; kind: string; question: string; pass: boolean | null; detail: string;
  expected?: string; answer: string; sqls: string[]; usd: number | null; ms: number;
};

async function ask(base: string, question: string): Promise<{ run: RunResult; ms: number; status: number }> {
  const started = Date.now();
  const res = await fetch(new URL("/api/assistente", base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ history: [{ role: "user", text: question }] }),
    signal: AbortSignal.timeout(180_000),
  });
  const run = parseNdjson(await res.text());
  return { run, ms: Date.now() - started, status: res.status };
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (n: string) => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  const dry = argv.includes("--dry-run");
  const base = argv.find((a) => !a.startsWith("--"));
  const evalsPath = path.resolve(flag("evals") ?? path.join(here, "evals.json"));
  const expectedPath = path.resolve(flag("expected") ?? path.join(here, "expected.mts"));
  const only = flag("only")?.split(",");
  let entries: EvalEntry[] = JSON.parse(readFileSync(evalsPath, "utf8"));
  if (only) entries = entries.filter((e) => only.includes(e.id));
  if (!dry && !base) {
    console.error("usage: run-evals.mts <baseUrl> [--only=a,b] | --dry-run");
    process.exitCode = 64;
    return;
  }
  const adapter: Adapter = await import(pathToFileURL(expectedPath).href);

  try {
    if (dry) {
      process.exitCode = (await dryRun(entries, adapter)) ? 1 : 0;
      return;
    }

    const rows: Row[] = [];
    let stopped: string | null = null;
    for (const e of entries) {
      if (stopped) break;
      let row: Row;
      try {
        const resolved = e.kind === "number" ? await adapter.resolveExpected(e.expected!) : undefined;
        const { run, ms, status } = await ask(base!, e.question);
        const limit = run.errors.find((x) => /^limite_/.test(x.code));
        if (limit) { stopped = `${limit.code} on "${e.id}": ${limit.message}`; break; }
        const score: Score = status !== 200
          ? { pass: false, detail: `HTTP ${status}` }
          : run.errors.length
            ? { pass: false, detail: `error event ${run.errors[0].code}` }
            : e.kind === "number" ? scoreNumber(e, resolved!, e.expected!.tolerance, run) : scoreTrap(e, run);
        row = { id: e.id, kind: e.kind, question: e.question, pass: score.pass, detail: score.detail,
          expected: resolved ? summarize(resolved) : undefined, answer: run.text, sqls: run.queries.map((q) => q.sql),
          usd: run.usd ?? null, ms };
      } catch (err) {
        row = { id: e.id, kind: e.kind, question: e.question, pass: false, detail: `runner error: ${err instanceof Error ? err.message : err}`, answer: "", sqls: [], usd: null, ms: 0 };
      }
      rows.push(row);
      console.log(`${row.pass ? "PASS" : "FAIL"}  ${row.id.padEnd(30)} ${(row.usd === null ? "   n/a" : "$" + row.usd.toFixed(4)).padStart(8)} ${String(row.ms).padStart(6)}ms  ${row.pass ? "" : row.detail}`);
    }

    const num = rows.filter((r) => r.kind === "number");
    const trap = rows.filter((r) => r.kind === "trap");
    const costs = rows.map((r) => r.usd).filter((u): u is number => u !== null);
    const meanCost = costs.length === rows.length && rows.length ? costs.reduce((a, b) => a + b, 0) / rows.length : null;
    const complete = !stopped && rows.length === entries.length;
    const gate = complete && num.every((r) => r.pass) && trap.every((r) => r.pass) && meanCost !== null && meanCost < 0.15;
    console.log(`\nnumbers ${num.filter((r) => r.pass).length}/${num.length}  traps ${trap.filter((r) => r.pass).length}/${trap.length}  ` +
      `mean cost ${meanCost === null ? "unknown (server needs ASSISTENTE_EVAL=1)" : "$" + meanCost.toFixed(4)}  gate ${gate ? "PASS" : "FAIL"}`);
    if (stopped) console.log(`STOPPED: ${stopped}`);

    const outDir = path.resolve(flag("out") ?? path.join(here, "..", "out"));
    mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, `evals-${new Date().toISOString().slice(0, 10)}.json`);
    writeFileSync(file, JSON.stringify({ base, gate, meanCost, stopped, rows }, null, 2));
    console.log(`wrote ${file}`);
    process.exitCode = stopped ? 2 : gate ? 0 : 1;
  } finally {
    await adapter.closeExpected?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
