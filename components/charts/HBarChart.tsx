"use client";

import PlotlyChart from "./PlotlyChart";
import {
  CHART_COLORS,
  CHART_FONT,
  FALLBACK_SERIES_COLOR,
  PLOTLY_FONT,
  PLOTLY_HOVERLABEL,
  SEGMENT_COLORS,
} from "@/lib/chart-theme";
import { formatBRL } from "@/lib/formatting";
import type { Segment } from "@/lib/types";

interface HBarChartProps {
  data: {
    NomeReduzido: string;
    Segmento: string;
    value: number;
  }[];
  format: "pct" | "currency";
  label: string;
}

export default function HBarChart({ data, format }: HBarChartProps) {
  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border bg-card">
        <span className="text-muted-foreground">Nenhum dado encontrado</span>
      </div>
    );
  }

  const top20 = data.slice(0, 20);
  // Plotly renders bottom-to-top, so reverse for rank #1 at top
  const chartData = [...top20].reverse();

  const colors = chartData.map(
    (d) => SEGMENT_COLORS[d.Segmento as Segment] ?? FALLBACK_SERIES_COLOR
  );

  const textVals = chartData.map((d) =>
    format === "currency" ? formatBRL(d.value) : `${d.value.toFixed(1)}%`
  );

  const height = Math.max(400, top20.length * 36);

  return (
    <div className="relative w-full overflow-hidden" style={{ height }}>
      <PlotlyChart
        data={[
          {
            type: "bar",
            orientation: "h",
            y: chartData.map((d) => d.NomeReduzido.toUpperCase()),
            x: chartData.map((d) => d.value),
            marker: { color: colors, cornerradius: 4 },
            text: textVals,
            textposition: "outside",
            textfont: { size: 11, family: CHART_FONT, color: CHART_COLORS.muted },
            cliponaxis: false,
            hovertemplate:
              format === "currency"
                ? "<b>%{y}</b><br>Valor: %{text}<extra></extra>"
                : "<b>%{y}</b><br>Valor: %{x:.2f}%<extra></extra>",
          },
        ]}
        layout={{
          paper_bgcolor: "transparent",
          plot_bgcolor: "transparent",
          font: PLOTLY_FONT,
          margin: { l: 200, r: 80, t: 10, b: 30 },
          height,
          autosize: true,
          yaxis: {
            gridcolor: CHART_COLORS.grid,
            tickfont: { size: 12, family: CHART_FONT, color: CHART_COLORS.foreground },
            automargin: true,
          },
          xaxis: {
            gridcolor: CHART_COLORS.grid,
            tickfont: { color: CHART_COLORS.muted },
            showline: false,
            zeroline: false,
          },
          hoverlabel: PLOTLY_HOVERLABEL,
          showlegend: false,
        }}
        config={{ displayModeBar: false, responsive: true }}
        useResizeHandler
        style={{ width: "100%", height: "100%" }}
      />
    </div>
  );
}
