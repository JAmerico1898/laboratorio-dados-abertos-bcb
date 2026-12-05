import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { getSqlRunner } from "@/lib/assistente/sql";
import { validateChartSpec } from "@/lib/assistente/chart";
import { executeTool, TOOLS } from "@/lib/assistente/tools";
import { buildSystemPrompt } from "@/lib/assistente/prompt";
import type { AssistantConfig, ChartSpec } from "@/lib/assistente/types";

let dir: string;
let runner: Awaited<ReturnType<typeof getSqlRunner>>;

before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "assistente-tools-"));
  const file = path.join(dir, "metricas.parquet").split(path.sep).join("/");
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  try {
    await conn.run(`
      COPY (
        SELECT * FROM (VALUES
          ('ativo_total', 'Ativo total', 'BRL'),
          ('basileia', 'Índice de Basileia', 'pct'),
          ('o''brien', 'Quote test', 'pct')
        ) t(metrica, rotulo, unidade)
      ) TO '${file}' (FORMAT parquet)`);
  } finally {
    conn.closeSync();
    instance.closeSync();
  }
  runner = await getSqlRunner({ metricas: file });
});

after(() => rmSync(dir, { recursive: true, force: true }));

const bars = (n: number): ChartSpec => ({
  type: "bar",
  title: "t",
  unit: "R$ bi",
  x: Array.from({ length: n }, (_, i) => `B${i}`),
  y: Array.from({ length: n }, (_, i) => i + 1),
  orientation: "h",
});

describe("validateChartSpec", () => {
  test("accepts 10 bars", () => assert.equal(validateChartSpec(bars(10)).x.length, 10));
  test("rejects length mismatch", () =>
    assert.throws(() => validateChartSpec({ ...bars(3), y: [1, 2] }), /Gráfico inválido/));
  test("rejects 51 points", () =>
    assert.throws(() => validateChartSpec(bars(51)), /Gráfico inválido/));
  test("rejects NaN", () =>
    assert.throws(() => validateChartSpec({ ...bars(2), y: [1, NaN] }), /Gráfico inválido/));
  test("rejects bad type and series length", () => {
    assert.throws(() => validateChartSpec({ ...bars(2), type: "pie" }), /Gráfico inválido/);
    assert.throws(() => validateChartSpec({ ...bars(2), series: ["a"] }), /Gráfico inválido/);
  });
});

describe("executeTool", () => {
  test("sql_query returns rows and a query event", async () => {
    const r = await executeTool("sql_query", { sql: "SELECT 1 AS a" }, runner);
    assert.equal(r.isError, false);
    assert.deepEqual(JSON.parse(r.content), { columns: ["a"], rows: [[1]], truncated: false });
    assert.equal(r.event?.type, "query");
  });
  test("sql_query guard error is isError without event", async () => {
    const r = await executeTool("sql_query", { sql: "DROP TABLE x" }, runner);
    assert.equal(r.isError, true);
    assert.equal(r.event, undefined);
  });
  test("render_chart ok and invalid", async () => {
    const ok = await executeTool("render_chart", bars(3), runner);
    assert.deepEqual([/escreva agora a resposta completa/.test(ok.content), ok.isError, ok.event?.type], [true, false, "chart"]);
    const bad = await executeTool("render_chart", bars(51), runner);
    assert.equal(bad.isError, true);
  });
  test("unknown tool", async () => {
    const r = await executeTool("nope", {}, runner);
    assert.equal(r.isError, true);
    assert.match(r.content, /nope/);
  });
  test("describe_dataset returns schema text", async () => {
    const r = await executeTool("describe_dataset", {}, runner);
    assert.equal(r.isError, false);
    assert.match(r.content, /metricas/);
  });
  test("get_metric_definitions filters by keys, escapes quotes, and lists all", async () => {
    const some = await executeTool("get_metric_definitions", { keys: ["basileia", "o'brien"] }, runner);
    assert.equal(some.isError, false);
    assert.equal(JSON.parse(some.content).rows.length, 2);
    const injected = await executeTool("get_metric_definitions", { keys: ["x' OR '1'='1"] }, runner);
    assert.equal(JSON.parse(injected.content).rows.length, 0);
    const all = await executeTool("get_metric_definitions", {}, runner);
    assert.equal(JSON.parse(all.content).rows.length, 3);
    const bad = await executeTool("get_metric_definitions", { keys: "basileia" }, runner);
    assert.equal(bad.isError, true);
  });
  test("TOOLS names", () =>
    assert.deepEqual(TOOLS.map((t) => t.name), [
      "describe_dataset",
      "get_metric_definitions",
      "sql_query",
      "render_chart",
    ]));
});

describe("buildSystemPrompt", () => {
  test("includes domain prompt; cache_control on last block only", () => {
    const config = { domainPrompt: "DOMINIO-XYZ" } as AssistantConfig;
    const blocks = buildSystemPrompt(config, "ESQUEMA-ABC");
    const text = blocks.map((b) => b.text).join("\n");
    assert.match(text, /DOMINIO-XYZ/);
    assert.match(text, /ESQUEMA-ABC/);
    blocks.forEach((b, i) =>
      assert.equal(b.cache_control?.type === "ephemeral", i === blocks.length - 1),
    );
  });
});
