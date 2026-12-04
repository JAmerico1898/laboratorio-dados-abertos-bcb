import type { Segment } from "./types";

// Chart theme for the light tokens in app/globals.css. Plotly and the SVG
// cartogram take literal colors, not CSS variables, so the values are
// repeated here. Keep them in step with globals.css.

// next/font registers the faces under their own names.
export const CHART_FONT = "Inter, Arial, Helvetica, sans-serif";
export const CHART_HEADING_FONT = "Manrope, Inter, Arial, Helvetica, sans-serif";

export const CHART_COLORS = {
  foreground: "#0f172a", // --foreground
  muted: "#5c6b7f", // --muted-foreground
  surface: "#ffffff", // --card
  surfaceMuted: "#f1f5f9", // --muted
  border: "#e2e8f0", // --border
  primary: "#0e7490", // --primary
  grid: "rgba(15,23,42,0.08)",
  outline: "#cbd5e1", // map outline, slate-300
  shadow: "rgba(15,23,42,0.25)",
  onFill: "#ffffff", // labels drawn on a colored fill
} as const;

// Segment identity. Each color keeps its old hue family and is dark enough
// for white text (>= 4.5:1). Seven hues cannot all clear the dataviz CVD
// target, so segment names always appear as text next to the color.
// Checked with the dataviz validator (all pairs): normal-vision min ΔE 10.9
// (was 5.8), CVD min ΔE 4.9 (was 1.7).
export const SEGMENT_COLORS: Record<Segment, string> = {
  N1: "#e11d48", // rose-600
  N2: "#9a3412", // orange-800
  N4: "#2563eb", // blue-600
  S1: "#0e7490", // cyan-700 (brand)
  S2: "#15803d", // green-700
  S3: "#a16207", // yellow-700
  S4: "#5b21b6", // violet-800
};

export const FALLBACK_SERIES_COLOR = CHART_COLORS.muted;

// Region palette for the cartogram, also --chart-1..5 in globals.css.
// Passes every dataviz validator check on white, all pairs
// (CVD min ΔE 8.1, normal-vision min ΔE 16.7), and takes white labels.
export const REGION_COLORS = {
  Norte: "#db2777", // pink-600
  Nordeste: "#92400e", // amber-800
  "Centro-Oeste": "#7c3aed", // violet-600
  Sudeste: "#1e40af", // blue-800
  Sul: "#047857", // emerald-700
} as const;

// Shared Plotly layout pieces.
export const PLOTLY_FONT = { family: CHART_FONT, color: CHART_COLORS.foreground };

export const PLOTLY_HOVERLABEL = {
  bgcolor: CHART_COLORS.surface,
  bordercolor: CHART_COLORS.border,
  font: { color: CHART_COLORS.foreground, family: CHART_FONT, size: 13 },
};
