"use client";

import { useState } from "react";
import useSWR from "swr";
import PlotlyChart from "@/components/charts/PlotlyChart";
import { MODALITIES } from "@/lib/constants";
import {
  CHART_COLORS,
  CHART_HEADING_FONT,
  PLOTLY_FONT,
  PLOTLY_HOVERLABEL,
} from "@/lib/chart-theme";
import { Skeleton } from "@/components/ui/skeleton";

const fetcher = (url: string) => fetch(url).then((r) => r.json());

export default function ChartsTab({ segment }: { segment: "pf" | "pj" }) {
  const mods = MODALITIES.filter((m) => m.segmento === segment);
  const [selectedMod, setSelectedMod] = useState(mods[0]?.slug ?? "");

  const { data, isLoading } = useSWR(
    selectedMod ? `/api/taxas/${selectedMod}?segment=${segment}` : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 300000 }
  );

  // Build median time series from rates
  let chartData: { x: string[]; y: number[] } = { x: [], y: [] };

  if (data?.rates && data.rates.length > 0) {
    // Group by date, compute median
    const byDate = new Map<string, number[]>();
    for (const r of data.rates) {
      const dateStr = String(
        r._date ?? r.InicioPeriodo ?? r.Mes ?? ""
      );
      if (!dateStr) continue;
      const rate = Number(r.TaxaJurosAoAno ?? 0);
      if (rate <= 0) continue;
      if (!byDate.has(dateStr)) byDate.set(dateStr, []);
      byDate.get(dateStr)!.push(rate);
    }

    const sorted = [...byDate.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    );

    // Last 10 years only
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 10);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const filtered = sorted.filter(([d]) => d >= cutoffStr);
    const finalData = filtered.length > 0 ? filtered : sorted;

    chartData = {
      x: finalData.map(([d]) => d),
      y: finalData.map(([, rates]) => {
        const s = [...rates].sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length % 2 === 0
          ? (s[mid - 1] + s[mid]) / 2
          : s[mid];
      }),
    };
  }

  const modName =
    mods.find((m) => m.slug === selectedMod)?.name ?? selectedMod;

  return (
    <>
      <div className="mb-4">
        <label htmlFor="chart-modality" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Modalidade
        </label>
        <select
          id="chart-modality"
          value={selectedMod}
          onChange={(e) => setSelectedMod(e.target.value)}
          className="h-10 w-full rounded-lg border border-input bg-card px-4 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {mods.map((m) => (
            <option key={m.slug} value={m.slug}>
              {m.name}
            </option>
          ))}
        </select>
      </div>

      {isLoading && <Skeleton className="rounded-xl h-[400px]" />}

      {!isLoading && chartData.x.length > 0 && (
        <>
          <div className="relative h-[400px] w-full overflow-hidden">
            <PlotlyChart
              data={[
                {
                  type: "scatter",
                  mode: "markers",
                  x: chartData.x,
                  y: chartData.y,
                  marker: { color: CHART_COLORS.primary, size: 3, opacity: 0.6 },
                  hovertemplate:
                    "%{x}<br>Mediana: %{y:,.2f}% a.a.<extra></extra>",
                },
              ]}
              layout={{
                paper_bgcolor: "transparent",
                plot_bgcolor: "transparent",
                font: { ...PLOTLY_FONT, color: CHART_COLORS.muted },
                margin: { l: 50, r: 20, t: 40, b: 40 },
                title: {
                  text: `Mediana das Taxas: ${modName}`,
                  font: { size: 15, color: CHART_COLORS.foreground, family: CHART_HEADING_FONT },
                },
                xaxis: {
                  gridcolor: CHART_COLORS.grid,
                  showline: false,
                  title: { text: "Período", font: { color: CHART_COLORS.muted } },
                  automargin: true,
                },
                yaxis: {
                  gridcolor: CHART_COLORS.grid,
                  showline: false,
                  title: { text: "Taxa (% a.a.)", font: { color: CHART_COLORS.muted } },
                  automargin: true,
                },
                hoverlabel: PLOTLY_HOVERLABEL,
                autosize: true,
              }}
              config={{ displayModeBar: false, responsive: true }}
              useResizeHandler
              style={{ width: "100%", height: "100%" }}
            />
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            📊 {data?.rates?.length?.toLocaleString() ?? 0} observações
          </p>
        </>
      )}

      {!isLoading && chartData.x.length === 0 && (
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          Nenhum dado encontrado para esta modalidade.
        </div>
      )}
    </>
  );
}
