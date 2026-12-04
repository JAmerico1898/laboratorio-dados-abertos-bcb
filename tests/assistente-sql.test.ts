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
    const t0 = Date.now();
    await rejectsWith(
      "SELECT count(*) FROM range(1000000000) a, range(1000000000) b",
      (m) => m.includes("tempo limite"),
    );
    assert.ok(Date.now() - t0 < 6000, `took ${Date.now() - t0} ms`);
    const r = await runner.runQuery("SELECT 42 AS x");
    assert.deepEqual(r.rows, [[42]]);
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
