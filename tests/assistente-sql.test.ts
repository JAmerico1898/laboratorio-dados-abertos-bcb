import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { getSqlRunner } from "@/lib/assistente/sql";

let dir: string;
let tables: Record<string, string>;
type Runner = Awaited<ReturnType<typeof getSqlRunner>>;
let runner: Runner;

before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "assistente-sql-"));
  const file = path.join(dir, "fatos_if.parquet");
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  try {
    await conn.run(`
      COPY (
        SELECT * FROM (VALUES
          ('Banco A', 202403, 'ativo_total', 100.5::DOUBLE, DATE '2024-03-31'),
          ('Banco B', 202403, 'ativo_total', 200.0::DOUBLE, DATE '2024-03-31'),
          ('Banco A', 202406, 'basileia', 14.77::DOUBLE, DATE '2024-06-30')
        ) t(nome, trimestre, metrica, valor, data_base)
      ) TO '${file.split(path.sep).join("/")}' (FORMAT parquet)`);
  } finally {
    conn.closeSync();
    instance.closeSync();
  }
  tables = { fatos_if: file };
  runner = await getSqlRunner(tables);
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function rejectsWith(sql: string, check: (message: string) => boolean) {
  await assert.rejects(runner.runQuery(sql), (err: unknown) => {
    assert.ok(err instanceof Error, `${sql}: not an Error`);
    assert.ok(check(err.message), `${sql}: unexpected message "${err.message}"`);
    return true;
  });
}

describe("SQL runner", () => {
  test("runs select and returns columns and rows", async () => {
    const r = await runner.runQuery(
      "SELECT nome, valor FROM fatos_if WHERE metrica = 'ativo_total' ORDER BY nome",
    );
    assert.deepEqual(r.columns, ["nome", "valor"]);
    assert.deepEqual(r.rows, [
      ["Banco A", 100.5],
      ["Banco B", 200],
    ]);
    assert.equal(r.truncated, false);
    assert.match(r.sql, /fatos_if/);
  });

  test("returns JSON-serializable plain values", async () => {
    const r = await runner.runQuery(
      "SELECT count(*) AS n, max(data_base) AS d, 1.25::DECIMAL(10,2) AS dec, 2::HUGEINT AS h FROM fatos_if",
    );
    assert.deepEqual(r.rows, [[3, "2024-06-30", 1.25, 2]]);
    assert.doesNotThrow(() => JSON.stringify(r));
  });

  test("keeps ORDER BY of the inner query", async () => {
    const r = await runner.runQuery("SELECT valor FROM fatos_if ORDER BY valor DESC");
    assert.deepEqual(r.rows, [[200], [100.5], [14.77]]);
  });

  test("caps at 200 rows", async () => {
    const r = await runner.runQuery("SELECT * FROM range(500)");
    assert.equal(r.rows.length, 200);
    assert.equal(r.truncated, true);
  });

  test("accepts leading comments, whitespace, lowercase and WITH", async () => {
    const a = await runner.runQuery("  /* note */\n -- line\n select 1 AS a;");
    assert.deepEqual(a.rows, [[1]]);
    const b = await runner.runQuery("with t AS (SELECT 2 AS b) SELECT * FROM t -- trailing");
    assert.deepEqual(b.rows, [[2]]);
  });

  test("rejects external access and multi-statement", async () => {
    for (const sql of [
      "SELECT * FROM read_csv('package.json')",
      "COPY t TO 'x.csv'",
      "ATTACH 'x.db'",
      "INSTALL httpfs",
      "SELECT 1; SELECT 2",
      "CREATE TABLE z AS SELECT 1",
      "SET enable_external_access=true",
      // Bypass attempts on the keyword pre-check.
      "  /* x */ copy fatos_if TO 'x.csv'",
      "-- c\nattach 'x.db'",
      "SELECT * FROM 'package.json'",
      "SELECT * FROM glob('*')",
      "LOAD httpfs",
      "WITH t AS (SELECT 1) SELECT * FROM t; DROP TABLE fatos_if",
      "PRAGMA version",
    ]) {
      await rejectsWith(sql, (m) => m.startsWith("SQL não permitido"));
    }
    // The table survived the attempts.
    const r = await runner.runQuery("SELECT count(*) FROM fatos_if");
    assert.deepEqual(r.rows, [[3]]);
  });

  test("external access is disabled and configuration locked in DuckDB", async () => {
    const r = await runner.runQuery(
      "SELECT current_setting('enable_external_access') AS ext, current_setting('lock_configuration') AS lock",
    );
    assert.deepEqual(r.rows, [[false, true]]);
  });

  test("passes ordinary SQL errors through without the guard prefix", async () => {
    await rejectsWith(
      "SELECT coluna_que_nao_existe FROM fatos_if",
      (m) => !m.startsWith("SQL não permitido") && /coluna_que_nao_existe/.test(m),
    );
    await rejectsWith("SELECT FROM WHERE", (m) => !m.startsWith("SQL não permitido"));
  });

  test("interrupts slow query", async () => {
    // CPU-only aggregate: streams, so only the timeout can stop it.
    const t0 = Date.now();
    await rejectsWith(
      "SELECT sum(hash(range)) FROM range(1000000000000)",
      (m) => m.includes("tempo limite"),
    );
    assert.ok(Date.now() - t0 < 6000, `took ${Date.now() - t0} ms`);
    const r = await runner.runQuery("SELECT 42 AS x");
    assert.deepEqual(r.rows, [[42]]);
  });

  test("cross join of huge ranges fails within the limits", async () => {
    // Hits the memory limit or the timeout, whichever comes first.
    const t0 = Date.now();
    await assert.rejects(
      runner.runQuery("SELECT count(*) FROM range(1000000000) a, range(1000000000) b"),
      /tempo limite|grande demais/,
    );
    assert.ok(Date.now() - t0 < 6000, `took ${Date.now() - t0} ms`);
    const r = await runner.runQuery("SELECT 42 AS x");
    assert.deepEqual(r.rows, [[42]]);
  });

  test("bounds result size for huge strings", async () => {
    const t0 = Date.now();
    const r = await runner.runQuery("SELECT repeat('x', 20000000) AS s FROM range(201)");
    assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
    assert.equal(r.truncated, true);
    assert.ok(r.rows.length > 0);
    assert.ok((r.rows[0][0] as string).length <= 1000);
    assert.ok(JSON.stringify(r).length <= 300 * 1024);
  });

  test("bounds nested values and keeps scalars typed", async () => {
    const r = await runner.runQuery(
      "SELECT [repeat('y', 5000)] AS l, 7 AS n, 7 AS n, DATE '2024-01-02' AS d",
    );
    assert.deepEqual(r.columns, ["l", "n", "n", "d"]);
    assert.ok((r.rows[0][0] as string).length <= 1000);
    assert.deepEqual(r.rows[0].slice(1), [7, 7, "2024-01-02"]);
  });

  test("memory and threads are bounded and locked", async () => {
    const r = await runner.runQuery(
      "SELECT current_setting('memory_limit') AS m, current_setting('threads') AS t, current_setting('temp_directory') AS d",
    );
    const [m, t, d] = r.rows[0] as [string, number, string];
    assert.match(m, /^4\d\d\.\d MiB$/);
    assert.equal(t, 2);
    assert.equal(d, "");
    const p = await runner.runQuery("SELECT current_setting('allowed_paths') AS p");
    assert.ok(String(p.rows[0][0]).includes("fatos_if.parquet"));
    assert.ok(!String(p.rows[0][0]).includes("package.json"));
  });

  test("is a singleton per tables map", async () => {
    assert.equal(await getSqlRunner({ ...tables }), runner);
  });

  test("describe lists tables, columns and enumerable values", async () => {
    const text = await runner.describe();
    assert.match(text, /fatos_if/);
    assert.match(text, /nome VARCHAR/);
    assert.match(text, /valor DOUBLE/);
    assert.match(text, /202403/);
    assert.match(text, /202406/);
    assert.match(text, /ativo_total/);
    assert.match(text, /basileia/);
  });
});

describe("SQL runner on the real curated tables", () => {
  const DIR = path.join(process.cwd(), "data", "assistente");
  const real = Object.fromEntries(
    ["fatos_if", "taxas", "metricas"].map((t) => [t, path.join(DIR, `${t}.parquet`)]),
  );
  let r: Runner;

  before(async () => {
    r = await getSqlRunner(real);
  });

  async function timed(sql: string) {
    const t0 = Date.now();
    const res = await r.runQuery(sql);
    const ms = Date.now() - t0;
    assert.ok(ms < 3000, `${sql}: took ${ms} ms`);
    assert.ok(res.rows.length > 0, `${sql}: no rows`);
    return res;
  }

  test("runs realistic queries", async () => {
    await timed(
      "SELECT instituicao, avg(taxa_mes) FROM taxas WHERE modalidade ILIKE '%cheque%' AND frequencia='semanal' GROUP BY 1 ORDER BY 2 LIMIT 10",
    );
    await timed(
      "SELECT * FROM (SELECT modalidade, instituicao, taxa_mes, row_number() OVER (PARTITION BY modalidade ORDER BY taxa_mes) AS rn FROM taxas) WHERE rn <= 3",
    );
    await timed(
      "SELECT nome, valor FROM fatos_if WHERE metrica='basileia' AND material ORDER BY valor DESC",
    );
    const join = await timed(
      `SELECT a.nome, a.valor AS atual, b.valor AS anterior
       FROM fatos_if a JOIN fatos_if b
         ON a.fonte = b.fonte AND a.cod_inst = b.cod_inst AND a.metrica = b.metrica
       WHERE a.metrica = 'ativo_total' AND a.trimestre = 202606 AND b.trimestre = 202603
       ORDER BY a.valor DESC LIMIT 10`,
    );
    assert.equal(join.rows.length, 10);
  });

  test("keeps resident memory small", async () => {
    const m = await r.runQuery("SELECT sum(memory_usage_bytes) AS b FROM duckdb_memory()");
    assert.ok(Number(m.rows[0][0]) < 64 * 1024 * 1024, `resident ${m.rows[0][0]} bytes`);
  });

  test("denies files outside the allowlist", async () => {
    const data = path.join(process.cwd(), "data").split(path.sep).join("/");
    for (const sql of [
      "SELECT * FROM read_csv('package.json')",
      `SELECT * FROM read_parquet('${data}/cadastro_202606.parquet')`,
      `SELECT * FROM '${data}/assistente/../cadastro_202606.parquet'`,
      `SELECT * FROM read_parquet('${data}/assistente/*.parquet')`,
      `SELECT * FROM glob('${data}/*')`,
    ]) {
      await assert.rejects(r.runQuery(sql), /^Error: SQL não permitido/, sql);
    }
  });

  test("describes the real tables", async () => {
    const t0 = Date.now();
    const text = await r.describe();
    assert.ok(Date.now() - t0 < 5000, `describe took ${Date.now() - t0} ms`);
    assert.match(text, /Tabela taxas \(2\d{6} linhas\)/);
    assert.match(text, /trimestre INTEGER — valores: \d{6}/);
  });
});

describe("getSqlRunner retry after failure", () => {
  test("a rejected creation is evicted, so the next call builds a new runner instead of replaying the failure", async () => {
    const bad = { "bad name": "x.parquet" };
    const first = getSqlRunner(bad);
    await assert.rejects(first, /Invalid table name/);
    const second = getSqlRunner(bad);
    assert.notStrictEqual(second, first);
    await assert.rejects(second, /Invalid table name/);
  });
});
