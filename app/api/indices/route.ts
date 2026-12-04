import { NextRequest, NextResponse } from "next/server";
import { getLatestQuarter } from "@/lib/data";
import { INDICES } from "@/lib/constants";
import { computeIndex } from "@/lib/indices";

export const runtime = "nodejs";

/**
 * Compute financial indices.
 * Reads from multiple reports and computes derived ratios (see lib/indices.ts).
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const indexKey = searchParams.get("index") ?? "basileia";
  const segmentsStr = searchParams.get("segments") ?? "S1,S2";
  const segments = segmentsStr.split(",").filter(Boolean);

  const indexDef = INDICES.find((i) => i.key === indexKey);
  if (!indexDef) {
    return NextResponse.json({ error: `Unknown index: ${indexKey}` }, { status: 400 });
  }

  const quarter = getLatestQuarter();
  let result = (await computeIndex(indexKey, quarter, segments)) ?? [];

  // Filter outliers (3σ beyond mean)
  if (result.length > 0) {
    const values = result.map((r) => r.value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const stdDev = Math.sqrt(
      values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length
    );
    const lower = mean - 3 * stdDev;
    const upper = mean + 3 * stdDev;
    result = result.filter((r) => r.value >= lower && r.value <= upper);
  }

  // Sort by value
  result.sort((a, b) =>
    indexDef.higherIsBetter ? b.value - a.value : a.value - b.value
  );

  // Compute stats
  const values = result.map((r) => r.value);
  const mean = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const sortedValues = [...values].sort((a, b) => a - b);
  const median =
    sortedValues.length > 0
      ? sortedValues.length % 2 === 0
        ? (sortedValues[sortedValues.length / 2 - 1] + sortedValues[sortedValues.length / 2]) / 2
        : sortedValues[Math.floor(sortedValues.length / 2)]
      : 0;

  return NextResponse.json(
    {
      institutions: result,
      median,
      mean,
      count: result.length,
      index: indexKey,
    },
    {
      headers: {
        "Cache-Control": "s-maxage=86400, stale-while-revalidate=86400",
      },
    }
  );
}
