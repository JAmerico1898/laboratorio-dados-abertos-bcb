import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const t0 = Date.now();
  const file = path
    .join(process.cwd(), "data", "taxas_d_cheque_especial_prefixado.parquet")
    .split(path.sep).join("/");
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  try {
    const count = await conn.runAndReadAll(
      `SELECT count(*) AS n FROM read_parquet('${file}')`,
    );
    const ver = await conn.runAndReadAll("SELECT version() AS v");
    return Response.json({
      ok: true,
      duckdb: String(ver.getRowObjects()[0].v),
      rows: Number(count.getRowObjects()[0].n),
      ms: Date.now() - t0,
    });
  } finally {
    conn.closeSync();
    instance.closeSync();
  }
}
