import { NextRequest, NextResponse } from "next/server";
import { getLatestQuarter, filterBySegments, computeSummary } from "@/lib/data";
import { computeIfdataVariable } from "@/lib/ifdata";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ report: string }> }
) {
  const report = parseInt((await params).report, 10);
  if (isNaN(report)) {
    return NextResponse.json({ error: "Invalid report" }, { status: 400 });
  }

  const searchParams = request.nextUrl.searchParams;
  const variableKey = searchParams.get("variable") ?? "";
  const segmentsStr = searchParams.get("segments") ?? "S1,S2";
  const annualized = searchParams.get("annualized") === "true";
  const segments = segmentsStr.split(",").filter(Boolean);

  const quarter = getLatestQuarter();

  const rows = await computeIfdataVariable(report, variableKey, quarter, {
    annualized,
    materiality: true,
  });
  if (rows === null) {
    return NextResponse.json({ error: `Unknown variable: ${variableKey}` }, { status: 400 });
  }
  let data = rows;

  // Compute system-wide total (all segments) before filtering
  const { total: systemTotal } = computeSummary(data);

  // Now filter by selected segments
  data = filterBySegments(data, segments);

  // Sort by absolute value descending
  data.sort((a, b) => Math.abs(b.Saldo) - Math.abs(a.Saldo));

  const { total, count, top5Share } = computeSummary(data);

  return NextResponse.json(
    {
      institutions: data,
      total,
      systemTotal,
      count,
      top5Share,
      quarter,
      variable: variableKey,
    },
    {
      headers: {
        "Cache-Control": "s-maxage=3600, stale-while-revalidate=86400",
      },
    }
  );
}
