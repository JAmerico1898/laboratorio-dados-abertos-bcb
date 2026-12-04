import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { computeIfdataVariable } from "@/lib/ifdata";
import { computeIndex } from "@/lib/indices";
import { RELATORIO_CREDITO_PF, RELATORIO_RESULTADO, RELATORIO_RESUMO } from "@/lib/constants";

const DATA = path.join(process.cwd(), "data").split(path.sep).join("/");
const OUT = `${DATA}/assistente`;
const FATOS = `read_parquet('${OUT}/fatos_if.parquet')`;

function quartersOf(re: RegExp): number[] {
  return readdirSync(DATA)
    .map((f) => re.exec(f)?.[1])
    .filter((q): q is string => Boolean(q))
    .map(Number)
    .sort((a, b) => a - b);
}

const balanceQuarters = quartersOf(/^cadastro_(\d{6})\.parquet$/);
const creditQuarters = quartersOf(/^cadastro_credito_(\d{6})\.parquet$/);
const latestBalance = balanceQuarters[balanceQuarters.length - 1];
const latestCredit = creditQuarters[creditQuarters.length - 1];

let instance: DuckDBInstance;
let conn: DuckDBConnection;

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  const reader = await conn.runAndReadAll(sql);
  return reader.getRowObjectsJS();
}

/** fatos_if values for one metric and quarter, keyed by cod_inst. */
async function facts(
  fonte: string,
  metrica: string,
  trimestre: number,
  onlyMaterial: boolean
): Promise<Map<string, number>> {
  const r = await rows(
    `SELECT cod_inst, valor FROM ${FATOS}
     WHERE fonte = '${fonte}' AND metrica = '${metrica}' AND trimestre = ${trimestre}
     ${onlyMaterial ? "AND material" : ""}`
  );
  return new Map(r.map((x) => [String(x.cod_inst), Number(x.valor)]));
}

function assertSameValues(
  actual: Map<string, number>,
  expected: { code: unknown; value: number }[],
  label: string
) {
  assert.ok(expected.length > 0, `${label}: reference computation returned no rows`);
  assert.equal(actual.size, expected.length, `${label}: row count`);
  for (const { code, value } of expected) {
    const got = actual.get(String(code));
    assert.notEqual(got, undefined, `${label}: missing cod_inst ${code}`);
    assert.ok(Math.abs(got! - value) < 1e-6, `${label}: ${code} ${got} != ${value}`);
  }
}

describe("assistant curated dataset", () => {
  before(async () => {
    instance = await DuckDBInstance.create(":memory:");
    conn = await instance.connect();
  });

  after(() => {
    conn?.closeSync();
    instance?.closeSync();
  });

  test("fatos_if covers every quarter with a cadastro", async () => {
    const r = await rows(
      `SELECT DISTINCT trimestre FROM ${FATOS} WHERE fonte = 'balanco' ORDER BY 1`
    );
    assert.deepEqual(r.map((x) => Number(x.trimestre)), balanceQuarters);
  });

  test("balance variables match computeIfdataVariable", async () => {
    for (const [report, key, annualized] of [
      [RELATORIO_RESUMO, "ativo_total", false],
      [RELATORIO_RESULTADO, "lucro_liquido", true],
    ] as const) {
      const ref = await computeIfdataVariable(report, key, latestBalance, {
        annualized,
        materiality: true,
      });
      assert.ok(ref);
      assertSameValues(
        await facts("balanco", key, latestBalance, true),
        ref.map((r) => ({ code: r.CodInst, value: r.Saldo })),
        key
      );
    }
  });

  test("credit variable matches", async () => {
    const ref = await computeIfdataVariable(RELATORIO_CREDITO_PF, "total_pf", latestCredit, {
      annualized: false,
      materiality: true,
    });
    assert.ok(ref);
    assertSameValues(
      await facts("credito", "total_pf", latestCredit, false),
      ref.map((r) => ({ code: r.CodInst, value: r.Saldo })),
      "total_pf"
    );
  });

  test("indices match computeIndex", async () => {
    for (const key of ["basileia", "provisoes_pct_carteira", "roa"]) {
      const ref = await computeIndex(key, latestBalance, []);
      assert.ok(ref);
      assertSameValues(
        await facts("balanco", key, latestBalance, false),
        ref.map((r) => ({ code: r.CodInst, value: r.value })),
        key
      );
    }
  });

  test("taxas row count equals source files", async () => {
    const [src] = await rows(
      `SELECT count(*)::DOUBLE AS n FROM read_parquet('${DATA}/taxas_*.parquet', union_by_name=true)`
    );
    const [out] = await rows(
      `SELECT count(*)::DOUBLE AS n FROM read_parquet('${OUT}/taxas.parquet')`
    );
    assert.ok(Number(src.n) > 0);
    assert.equal(Number(out.n), Number(src.n));
  });

  test("metricas has a row per metric key", async () => {
    const missing = await rows(
      `SELECT DISTINCT f.metrica FROM ${FATOS} f
       ANTI JOIN read_parquet('${OUT}/metricas.parquet') m USING (metrica)`
    );
    assert.deepEqual(missing, []);
  });
});
