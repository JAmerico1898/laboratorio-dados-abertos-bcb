"use client";

import { useState, useCallback } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import useSWR from "swr";
import SegmentFilter from "@/components/observatorio/SegmentFilter";
import HBarChart from "@/components/charts/HBarChart";
import { Skeleton } from "@/components/ui/skeleton";
import SegmentPill from "@/components/observatorio/SegmentPill";
import { Metric } from "@/components/observatorio/SummaryMetrics";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { INDICES, DEFAULT_SEGMENTS } from "@/lib/constants";
import { formatBRL, formatPct } from "@/lib/formatting";
import type { Segment, IndicesResponse, QuarterResponse } from "@/lib/types";

const HEAD =
  "h-auto bg-muted px-4 py-3.5 font-sans tabular-nums text-[10px] font-bold uppercase tracking-wider text-primary";

const fetcher = (url: string) => fetch(url).then((r) => r.json());

const CATEGORIES: Record<string, string[]> = {
  Ativos: ["credito_pct_ativos", "provisoes_pct_carteira"],
  Capital: ["basileia", "alavancagem", "pl_ajustado"],
  Resultado: [
    "resultado_intermediacao_pct",
    "despesa_captacao_pct",
    "roa",
    "eficiencia",
  ],
};

export default function IndicesClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const selectedIndex = searchParams.get("index") ?? "";
  const segments: Segment[] = (
    searchParams.get("seg")?.split(",").filter(Boolean) ?? DEFAULT_SEGMENTS
  ) as Segment[];

  const setIndex = useCallback(
    (key: string) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("index", key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [searchParams, router, pathname]
  );

  const setSegments = useCallback(
    (segs: Segment[]) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("seg", segs.join(","));
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [searchParams, router, pathname]
  );

  const [sortReversed, setSortReversed] = useState(false);

  const apiUrl = selectedIndex
    ? `/api/indices?index=${selectedIndex}&segments=${segments.join(",")}`
    : null;

  const { data, isLoading } = useSWR<IndicesResponse>(apiUrl, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 300000,
  });

  const { data: quarterData } = useSWR<QuarterResponse>("/api/quarter", fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 3600000,
  });

  const indexDef = INDICES.find((i) => i.key === selectedIndex);

  return (
    <>
      {/* Category-based index selector */}
      {Object.entries(CATEGORIES).map(([catName, keys]) => (
        <div key={catName} className="mb-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {catName}
          </h3>
          <div className="flex flex-wrap gap-2">
            {keys.map((key) => {
              const def = INDICES.find((i) => i.key === key);
              if (!def) return null;
              const isActive = selectedIndex === key;
              return (
                <Button
                  key={key}
                  variant={isActive ? "default" : "outline"}
                  aria-pressed={isActive}
                  onClick={() => setIndex(key)}
                  className={`h-9 px-4 font-semibold ${
                    isActive ? "" : "bg-card hover:border-primary/40 hover:text-primary"
                  }`}
                >
                  {def.label}
                </Button>
              );
            })}
          </div>
        </div>
      ))}

      <div className="my-4 border-t" />

      <SegmentFilter selected={segments} onChange={setSegments} />

      {!selectedIndex && (
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          👆 Selecione um índice acima para visualizar os dados.
        </div>
      )}

      {selectedIndex && isLoading && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="rounded-xl h-20" />
            ))}
          </div>
          <Skeleton className="rounded-xl h-[500px]" />
        </div>
      )}

      {selectedIndex && data && indexDef && (
        <>
          {/* Metrics */}
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Metric
              label="Mediana"
              value={
                indexDef.unit === "currency"
                  ? formatBRL(data.median)
                  : formatPct(data.median)
              }
            />
            <Metric
              label="Média"
              value={
                indexDef.unit === "currency"
                  ? formatBRL(data.mean)
                  : formatPct(data.mean)
              }
            />
            <Metric label="Nº de Instituições" value={data.count} />
            <Metric label="Índice" value={indexDef.label} valueClassName="text-base" />
            <Metric label="Período" value={quarterData?.label ?? "—"} />
          </div>

          <p className="mb-2 text-sm text-muted-foreground">
            {indexDef.description}
          </p>

          {/* Sort toggle */}
          <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground has-focus-visible:[&>span:first-of-type]:ring-3 has-focus-visible:[&>span:first-of-type]:ring-ring/50">
            <input
              type="checkbox"
              checked={sortReversed}
              onChange={(e) => setSortReversed(e.target.checked)}
              className="sr-only"
            />
            <span
              className={`inline-block h-5 w-9 rounded-full transition-colors ${
                sortReversed ? "bg-primary" : "bg-input"
              }`}
            >
              <span
                className={`mt-0.5 block h-4 w-4 rounded-full bg-white transition-transform ${
                  sortReversed ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </span>
            🔄 Inverter ordenação
          </label>

          {/* Bar chart */}
          <HBarChart
            data={
              sortReversed
                ? [...data.institutions].reverse()
                : data.institutions
            }
            format={indexDef.unit === "currency" ? "currency" : "pct"}
            label={indexDef.label}
          />

          {/* Ranking table */}
          <div className="mt-6">
            <h2 className="mb-3 font-heading text-xl font-bold text-foreground">📋 Ranking Completo</h2>
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className={`${HEAD} w-12`}>#</TableHead>
                    <TableHead className={HEAD}>Instituição</TableHead>
                    <TableHead className={`${HEAD} w-24`}>Segmento</TableHead>
                    <TableHead className={`${HEAD} w-36 text-right`}>
                      {indexDef.label.toUpperCase()}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(sortReversed
                    ? [...data.institutions].reverse()
                    : data.institutions
                  )
                    .slice(0, 20)
                    .map((inst, i) => (
                      <TableRow key={inst.CodInst}>
                        <TableCell className="px-4 py-3 text-center font-sans tabular-nums text-sm font-bold text-muted-foreground">
                          {i < 3
                            ? ["🏆", "🥈", "🥉"][i]
                            : `${i + 1}`}
                        </TableCell>
                        <TableCell className="whitespace-normal px-4 py-3 text-sm font-bold text-foreground">
                          {inst.NomeReduzido}
                        </TableCell>
                        <TableCell className="px-4 py-3">
                          <SegmentPill segment={inst.Segmento} />
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right font-sans tabular-nums text-sm font-bold text-foreground">
                          {indexDef.unit === "currency"
                            ? formatBRL(inst.value)
                            : `${inst.value.toFixed(2)}%`}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
