"use client";

import useSWR from "swr";
import DorlingCartogram from "@/components/charts/DorlingCartogram";
import { Skeleton } from "@/components/ui/skeleton";
import { Metric } from "@/components/observatorio/SummaryMetrics";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBRL } from "@/lib/formatting";
import { REGION_CENTROIDS } from "@/lib/constants";
import { REGION_COLORS } from "@/lib/chart-theme";
import type { IFDataResponse, QuarterResponse } from "@/lib/types";

const HEAD =
  "h-auto bg-muted px-4 py-3.5 font-sans tabular-nums text-[10px] font-bold uppercase tracking-wider text-primary";

const fetcher = (url: string) => fetch(url).then((r) => r.json());

const REGION_VARS = ["sudeste", "sul", "nordeste", "centro_oeste", "norte"];
const REGION_LABELS: Record<string, string> = {
  sudeste: "Sudeste",
  sul: "Sul",
  nordeste: "Nordeste",
  centro_oeste: "Centro-Oeste",
  norte: "Norte",
};

export default function CartogramaClient() {
  // Fetch all regions in parallel
  const results = REGION_VARS.map((v) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useSWR<IFDataResponse>(`/api/ifdata/9?variable=${v}&segments=S1,S2,S3,S4,N1,N2,N4`, fetcher, {
      revalidateOnFocus: false,
      dedupingInterval: 300000,
    })
  );

  const { data: quarterData } = useSWR<QuarterResponse>("/api/quarter", fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 3600000,
  });

  const isLoading = results.some((r) => r.isLoading);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="rounded-xl h-20" />
          ))}
        </div>
        <Skeleton className="rounded-xl h-[500px]" />
      </div>
    );
  }

  // Aggregate: sum all institutions per region
  const regionData: { name: string; value: number; color: string; cx: number; cy: number }[] = [];
  let grandTotal = 0;

  for (let i = 0; i < REGION_VARS.length; i++) {
    const key = REGION_VARS[i];
    const label = REGION_LABELS[key];
    const data = results[i].data;
    const total = data?.total ?? 0;
    grandTotal += total;

    const centroid = REGION_CENTROIDS[label];
    if (centroid) {
      regionData.push({
        name: label,
        value: total,
        color: REGION_COLORS[label as keyof typeof REGION_COLORS],
        cx: centroid.x,
        cy: centroid.y,
      });
    }
  }

  // Sort for table
  const sorted = [...regionData].sort((a, b) => b.value - a.value);
  const topRegion = sorted[0];
  const maxVal = topRegion?.value ?? 1;

  return (
    <>
      {/* Summary metrics */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric label="Crédito Total" value={formatBRL(grandTotal)} />
        <Metric
          label="Maior Região"
          value={
            topRegion
              ? `${topRegion.name} (${((topRegion.value / grandTotal) * 100).toFixed(1)}%)`
              : "—"
          }
        />
        <Metric label="Regiões" value={regionData.length} />
        <Metric label="Período" value={quarterData?.label ?? "—"} />
      </div>

      {/* Cartogram */}
      <DorlingCartogram regions={regionData} total={grandTotal} />

      {/* Data table */}
      <div className="mt-6">
        <h2 className="mb-3 font-heading text-xl font-bold text-foreground">📊 Dados por Região</h2>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={`${HEAD} w-12`}>#</TableHead>
                <TableHead className={HEAD}>Região</TableHead>
                <TableHead className={`${HEAD} w-36 text-right`}>Crédito Total</TableHead>
                <TableHead className={`${HEAD} w-20 text-right`}>% Total</TableHead>
                <TableHead className={`${HEAD} w-48`}></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((r, i) => {
                const pct = grandTotal > 0 ? (r.value / grandTotal) * 100 : 0;
                const barW = maxVal > 0 ? (r.value / maxVal) * 100 : 0;
                const medals = ["🥇", "🥈", "🥉"];
                return (
                  <TableRow key={r.name}>
                    <TableCell className="px-4 py-3 text-center font-sans tabular-nums text-sm font-bold text-muted-foreground">
                      {i < 3 ? medals[i] : `${i + 1}`}
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-3 w-3 rounded-full"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="text-sm font-bold text-foreground">
                          {r.name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="px-4 py-3 text-right font-sans tabular-nums text-sm font-bold text-foreground">
                      {formatBRL(r.value)}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-right font-sans tabular-nums text-xs font-semibold text-primary">
                      {pct.toFixed(1)}%
                    </TableCell>
                    <TableCell className="px-3 py-3">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${barW}%`,
                            backgroundColor: `${r.color}66`,
                          }}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>
    </>
  );
}
