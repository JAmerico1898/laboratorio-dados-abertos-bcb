import type { ChartSpec } from "./types";

const TYPES = ["bar", "line", "scatter"];
const MAX_POINTS = 50;

const fail = (reason: string): never => {
  throw new Error(`Gráfico inválido: ${reason}`);
};

/** Validates model-supplied chart input; returns it typed or throws a pt-BR Error. */
export function validateChartSpec(input: unknown): ChartSpec {
  if (typeof input !== "object" || input === null) return fail("entrada não é um objeto");
  const s = input as Record<string, unknown>;
  if (typeof s.type !== "string" || !TYPES.includes(s.type)) {
    return fail("type deve ser bar, line ou scatter");
  }
  if (typeof s.title !== "string" || !s.title) return fail("title ausente");
  if (typeof s.unit !== "string") return fail("unit ausente");
  if (s.orientation !== undefined && s.orientation !== "h" && s.orientation !== "v") {
    return fail("orientation deve ser h ou v");
  }
  const { x, y, series } = s;
  if (!Array.isArray(x) || !Array.isArray(y)) return fail("x e y devem ser listas");
  if (x.length !== y.length) return fail("x e y devem ter o mesmo tamanho");
  if (x.length < 1 || x.length > MAX_POINTS) return fail(`use de 1 a ${MAX_POINTS} pontos`);
  if (!x.every((v) => typeof v === "string" || (typeof v === "number" && Number.isFinite(v)))) {
    return fail("x deve conter textos ou números finitos");
  }
  if (!y.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return fail("todos os valores de y devem ser números finitos");
  }
  if (series !== undefined) {
    if (!Array.isArray(series) || series.length !== x.length || !series.every((v) => typeof v === "string")) {
      return fail("series deve ter o mesmo tamanho de x");
    }
  }
  return input as ChartSpec;
}
