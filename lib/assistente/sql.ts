// Guarded DuckDB runner for model-written SQL. Domain-agnostic core:
// tables arrive as an argument; nothing BCB-specific is imported here.
//
// Guard layers (any one blocking is enough):
// 1. First keyword, after stripping leading whitespace and SQL comments,
//    must be SELECT or WITH (case-insensitive).
// 2. DuckDB's own parser (extractStatements) must find exactly one
//    statement, and the prepared statement's type must be SELECT. This
//    catches what a keyword scan cannot (e.g. "SELECT 1; DROP ...").
// 3. Engine level: tables are VIEWs over read_parquet (not materialized, so
//    resident memory stays tiny and memory_limit can be small). allowed_paths
//    is set to exactly those parquet files, then enable_external_access=false
//    and lock_configuration=true: every other file, network, ATTACH and
//    extension access fails inside DuckDB and cannot be re-enabled. Those
//    DuckDB errors are reported as "SQL não permitido".
// Execution is wrapped as SELECT <bounded cols> FROM (<sql>) LIMIT 201. After
// QUERY_TIMEOUT_MS the caller gets a "tempo limite" error at once and the
// query is interrupted; DuckDB may need a moment to unwind (e.g. while
// materializing a join side), so the connection is closed when it stops.
// Each query gets its own connection, so an interrupt only affects that query.
//
// Resource bounds: DuckDB gets a small memory budget, few threads and no
// spill directory (Vercel's cwd is read-only and spilling would only let a
// query grow), so heavy queries fail fast with "Out of Memory". Results are
// bounded inside SQL (every non-scalar cell is cut to MAX_CELL_CHARS before
// it reaches JS) and again in JS by MAX_RESULT_CHARS of JSON output.
import {
  DuckDBInstance,
  DuckDBTypeId,
  StatementType,
  type DuckDBConnection,
  type DuckDBPreparedStatement,
} from "@duckdb/node-api";
import type { QueryResult } from "./types";

const MAX_ROWS = 200;
const QUERY_TIMEOUT_MS = 5000;
const MEMORY_LIMIT = "512MB";
const THREADS = 2;
const MAX_COLUMNS = 100;
const MAX_CELL_CHARS = 1000;
const MAX_RESULT_CHARS = 256 * 1024;

/** Types passed to JS as-is; anything else is cut to text in SQL. */
const SCALAR_TYPES = new Set<DuckDBTypeId>([
  DuckDBTypeId.BOOLEAN,
  DuckDBTypeId.TINYINT,
  DuckDBTypeId.SMALLINT,
  DuckDBTypeId.INTEGER,
  DuckDBTypeId.BIGINT,
  DuckDBTypeId.UTINYINT,
  DuckDBTypeId.USMALLINT,
  DuckDBTypeId.UINTEGER,
  DuckDBTypeId.UBIGINT,
  DuckDBTypeId.HUGEINT,
  DuckDBTypeId.UHUGEINT,
  DuckDBTypeId.FLOAT,
  DuckDBTypeId.DOUBLE,
  DuckDBTypeId.DECIMAL,
  DuckDBTypeId.DATE,
  DuckDBTypeId.TIMESTAMP,
  DuckDBTypeId.TIMESTAMP_S,
  DuckDBTypeId.TIMESTAMP_MS,
  DuckDBTypeId.TIMESTAMP_NS,
  DuckDBTypeId.TIMESTAMP_TZ,
  DuckDBTypeId.SQLNULL,
]);
/** Columns with at most this many distinct short values are enumerated in describe(). */
const ENUM_MAX_DISTINCT = 50;
const ENUM_MAX_AVG_LENGTH = 32;

export type SqlRunner = {
  runQuery(sql: string): Promise<QueryResult>;
  describe(): Promise<string>;
};

const runners = new Map<string, Promise<SqlRunner>>();

/** One runner per process and tables map. */
export function getSqlRunner(tables: Record<string, string>): Promise<SqlRunner> {
  const key = JSON.stringify(Object.entries(tables).sort(([a], [b]) => a.localeCompare(b)));
  let runner = runners.get(key);
  if (!runner) {
    runner = createRunner(tables);
    runners.set(key, runner);
    runner.catch(() => runners.delete(key));
  }
  return runner;
}

class GuardError extends Error {
  constructor(reason: string) {
    super(`SQL não permitido: ${reason}`);
  }
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quoteLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function createRunner(tables: Record<string, string>): Promise<SqlRunner> {
  const instance = await DuckDBInstance.create(":memory:");
  const setup = await instance.connect();
  try {
    await setup.run(
      `SET memory_limit='${MEMORY_LIMIT}'; SET threads=${THREADS}; SET temp_directory='';`,
    );
    const paths: string[] = [];
    for (const [name, file] of Object.entries(tables)) {
      if (!IDENTIFIER.test(name)) throw new Error(`Invalid table name: ${name}`);
      const p = quoteLiteral(file.replace(/\\/g, "/"));
      paths.push(p);
      await setup.run(`CREATE VIEW ${name} AS SELECT * FROM read_parquet(${p})`);
    }
    await setup.run(
      `SET allowed_paths=[${paths.join(", ")}];` +
        " SET enable_external_access=false; SET lock_configuration=true;",
    );
  } finally {
    setup.closeSync();
  }

  async function withConnection<T>(fn: (c: DuckDBConnection) => Promise<T>): Promise<T> {
    const conn = await instance.connect();
    try {
      return await fn(conn);
    } finally {
      conn.closeSync();
    }
  }

  async function runQuery(sql: string): Promise<QueryResult> {
    const keyword = firstKeyword(sql);
    if (keyword !== "SELECT" && keyword !== "WITH") {
      throw new GuardError("apenas consultas SELECT ou WITH são aceitas.");
    }

    const conn = await instance.connect();
    const work = execute(conn, sql);
    // Close only once DuckDB has actually stopped; an interrupted query can
    // take a moment to unwind after the caller has already been answered.
    const close = () => conn.closeSync();
    work.then(close, close);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        conn.interrupt();
        reject(
          new Error(
            `Consulta excedeu o tempo limite de ${QUERY_TIMEOUT_MS / 1000} s. Simplifique-a ou filtre mais.`,
          ),
        );
      }, QUERY_TIMEOUT_MS);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function execute(conn: DuckDBConnection, sql: string): Promise<QueryResult> {
    try {
      const inner = await assertSingleSelect(conn, sql);
      if (inner.columnCount > MAX_COLUMNS) {
        throw new Error(`A consulta retorna ${inner.columnCount} colunas; o máximo é ${MAX_COLUMNS}.`);
      }
      const body = sql.trim().replace(/;+\s*$/, "");
      const prepared = await assertSingleSelect(conn, boundedWrapper(inner, body));
      const reader = await prepared.runAndReadAll();
      const rows: unknown[][] = [];
      let size = 0;
      let truncated = false;
      for (const raw of reader.getRowsJS()) {
        const row = raw.map(toPlain);
        size += JSON.stringify(row).length;
        if (rows.length === MAX_ROWS || size > MAX_RESULT_CHARS) {
          truncated = true;
          break;
        }
        rows.push(row);
      }
      return { sql, columns: reader.columnNames(), rows, truncated };
    } catch (err) {
      throw mapError(err);
    }
  }

  async function describe(): Promise<string> {
    return withConnection(async (conn) => {
      const out: string[] = [];
      for (const name of Object.keys(tables)) {
        const count = await conn.runAndReadAll(`SELECT count(*) AS n FROM ${name}`);
        out.push(`Tabela ${name} (${Number(count.getRowObjectsJS()[0].n)} linhas):`);
        const cols = (await conn.runAndReadAll(`DESCRIBE ${name}`)).getRowObjectsJS();
        for (const col of cols) {
          const column = String(col.column_name);
          const type = String(col.column_type);
          let line = `- ${column} ${type}`;
          const values = await enumerate(conn, name, column, type);
          if (values) line += ` — valores: ${values.join(", ")}`;
          out.push(line);
        }
      }
      return out.join("\n");
    });
  }

  return { runQuery, describe };
}

/** Distinct values of a low-cardinality text or integer column, or null. */
async function enumerate(
  conn: DuckDBConnection,
  table: string,
  column: string,
  type: string,
): Promise<string[] | null> {
  if (!/^(VARCHAR|INTEGER|BIGINT|SMALLINT|TINYINT)$/.test(type)) return null;
  const col = `"${column.replace(/"/g, '""')}"`;
  const stats = (
    await conn.runAndReadAll(
      `SELECT count(DISTINCT ${col}) AS n, avg(length(${col}::VARCHAR)) AS len FROM ${table}`,
    )
  ).getRowObjectsJS()[0];
  if (Number(stats.n) > ENUM_MAX_DISTINCT || Number(stats.len) > ENUM_MAX_AVG_LENGTH) return null;
  const rows = (
    await conn.runAndReadAll(
      `SELECT DISTINCT ${col}::VARCHAR AS v FROM ${table} WHERE ${col} IS NOT NULL ORDER BY 1`,
    )
  ).getRowObjectsJS();
  return rows.map((r) => String(r.v));
}

/**
 * SELECT <bounded columns> FROM (<body>) AS q(c0, c1, ...) LIMIT 201.
 * Columns are renamed positionally (duplicate names stay addressable) and
 * aliased back; non-scalar cells become text cut to MAX_CELL_CHARS.
 */
function boundedWrapper(inner: DuckDBPreparedStatement, body: string): string {
  const n = inner.columnCount;
  const aliases = Array.from({ length: n }, (_, i) => `c${i}`);
  const cols = aliases.map((c, i) => {
    const name = `"${inner.columnName(i).replace(/"/g, '""')}"`;
    const type = inner.columnTypeId(i);
    if (SCALAR_TYPES.has(type)) return `${c} AS ${name}`;
    const text = type === DuckDBTypeId.VARCHAR ? c : `${c}::VARCHAR`;
    return `left(${text}, ${MAX_CELL_CHARS}) AS ${name}`;
  });
  return `SELECT ${cols.join(", ")} FROM (\n${body}\n) AS q(${aliases.join(", ")}) LIMIT ${MAX_ROWS + 1}`;
}

/** Parse with DuckDB; require exactly one statement of type SELECT. */
async function assertSingleSelect(conn: DuckDBConnection, sql: string) {
  const extracted = await conn.extractStatements(sql);
  if (extracted.count !== 1) {
    throw new GuardError("envie exatamente uma consulta por vez.");
  }
  const prepared = await extracted.prepare(0);
  if (prepared.statementType !== StatementType.SELECT) {
    throw new GuardError("apenas consultas SELECT ou WITH são aceitas.");
  }
  return prepared;
}

/** First keyword after leading whitespace and comments, upper-cased. */
function firstKeyword(sql: string): string {
  let s = sql;
  for (;;) {
    const next = s.replace(/^\s+/, "").replace(/^--[^\n]*(\n|$)/, "").replace(/^\/\*[\s\S]*?\*\//, "");
    if (next === s) break;
    s = next;
  }
  return (/^[A-Za-z]+/.exec(s)?.[0] ?? "").toUpperCase();
}

/** DuckDB refusals become guard errors; other errors pass through readable. */
function mapError(err: unknown): Error {
  if (err instanceof GuardError) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (
    message.startsWith("Permission Error") ||
    /disabled (by|through) configuration|configuration has been locked/.test(message)
  ) {
    return new GuardError(message.split("\n")[0]);
  }
  if (message.startsWith("Out of Memory")) {
    return new Error(
      "Consulta grande demais: excedeu o limite de memória. Filtre mais, agregue antes de juntar tabelas ou use LIMIT.",
    );
  }
  return err instanceof Error ? err : new Error(message);
}

/** Convert DuckDB JS values to JSON-serializable plain values. */
function toPlain(v: unknown): unknown {
  if (typeof v === "bigint") {
    return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  }
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
  }
  if (Array.isArray(v)) return v.map(toPlain);
  if (v instanceof Uint8Array) return `<${v.length} bytes>`;
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
  }
  if (typeof v === "number" && !Number.isFinite(v)) return null;
  return v;
}
