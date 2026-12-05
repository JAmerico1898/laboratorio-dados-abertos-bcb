"use client";

import { memo } from "react";
import PlotlyChart from "@/components/charts/PlotlyChart";
import {
  CHART_COLORS,
  CHART_FONT,
  PLOTLY_FONT,
  PLOTLY_HOVERLABEL,
  REGION_COLORS,
} from "@/lib/chart-theme";
import type { ChartSpec } from "@/lib/assistente/types";

const PALETTE = [CHART_COLORS.primary, ...Object.values(REGION_COLORS)];
const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const MAX_LABEL = 24;

const short = (s: string) => (s.length > MAX_LABEL ? s.slice(0, MAX_LABEL - 1) + "…" : s);

function ChartBlock({ spec }: { spec: ChartSpec }) {
  const horizontal = spec.type === "bar" && spec.orientation === "h";
  const names = spec.series ? [...new Set(spec.series)] : [""];
  const multi = names.length > 1;

  const traces = names.map((name, si) => {
    const idx = spec.x.map((_, i) => i).filter((i) => !spec.series || spec.series[i] === name);
    const cat = idx.map((i) => String(spec.x[i]));
    const val = idx.map((i) => spec.y[i]);
    const color = PALETTE[si % PALETTE.length];
    const base = {
      name: name || spec.title,
      customdata: cat,
      hovertemplate: `<b>%{customdata}</b><br>%{${horizontal ? "x" : "y"}:,.2f} ${spec.unit}<extra>${multi ? name : ""}</extra>`,
    };
    if (spec.type === "bar") {
      return {
        ...base,
        type: "bar",
        orientation: horizontal ? "h" : "v",
        [horizontal ? "y" : "x"]: horizontal ? cat.map(short) : cat,
        [horizontal ? "x" : "y"]: val,
        marker: { color, cornerradius: 4 },
        text: val.map((v) => nf.format(v)),
        textposition: "outside",
        textfont: { size: 11, family: CHART_FONT, color: CHART_COLORS.muted },
        cliponaxis: false,
      };
    }
    return {
      ...base,
      type: "scatter",
      mode: spec.type === "line" ? "lines+markers" : "markers",
      x: cat,
      y: val,
      line: { color, width: 2 },
      marker: { color, size: 7 },
    };
  });

  const n = spec.x.length;
  const height = horizontal ? Math.max(240, n * 32 + 50) : 340;
  const tick = { size: 12, family: CHART_FONT, color: CHART_COLORS.muted };
  const grid = { gridcolor: CHART_COLORS.grid, zeroline: false, showline: false, tickfont: tick };

  return (
    <figure className="my-3 rounded-xl border bg-card p-3 sm:p-4">
      <figcaption className="mb-1 font-heading text-sm font-bold text-foreground">
        {spec.title}
        {spec.unit && <span className="ml-1.5 font-sans font-normal text-muted-foreground">({spec.unit})</span>}
      </figcaption>
      <div className="w-full overflow-hidden" style={{ height }}>
        <PlotlyChart
          data={traces}
          layout={{
            paper_bgcolor: "transparent",
            plot_bgcolor: "transparent",
            font: PLOTLY_FONT,
            height,
            autosize: true,
            margin: { l: 4, r: horizontal ? 48 : 8, t: 8, b: horizontal ? 28 : 8 },
            hoverlabel: PLOTLY_HOVERLABEL,
            showlegend: multi,
            legend: { orientation: "h", y: -0.2, font: tick },
            ...(horizontal
              ? {
                  yaxis: { ...grid, automargin: true, autorange: "reversed", tickfont: { ...tick, color: CHART_COLORS.foreground } },
                  xaxis: { ...grid, automargin: true },
                }
              : {
                  xaxis: { ...grid, type: "category", automargin: true },
                  yaxis: { ...grid, automargin: true },
                }),
          }}
          config={{ displayModeBar: false, responsive: true }}
          useResizeHandler
          style={{ width: "100%", height: "100%" }}
        />
      </div>
    </figure>
  );
}

// Same spec object => same props => no Plotly.react while text streams.
export default memo(ChartBlock);
