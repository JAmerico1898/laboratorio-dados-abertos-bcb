import type Anthropic from "@anthropic-ai/sdk";
import { validateChartSpec } from "./chart";
import type { SqlRunner } from "./sql";
import type { AssistantConfig, QueryResult, StreamEvent } from "./types";

export type ToolOutcome = { content: string; event?: StreamEvent; isError: boolean };

const DEFAULT_METRICS = { table: "metricas", keyColumn: "metrica" };
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "describe_dataset",
    description:
      "Descreve as tabelas disponíveis: colunas, tipos e valores possíveis. Use quando precisar conferir o esquema.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_metric_definitions",
    description:
      "Retorna do dicionário de métricas a definição (rótulo, unidade, fórmula, descrição) das chaves pedidas, ou de todas se keys for omitido.",
    input_schema: {
      type: "object",
      properties: { keys: { type: "array", items: { type: "string" } } },
    },
  },
  {
    name: "sql_query",
    description:
      "Executa uma única consulta SELECT ou WITH (DuckDB) sobre as tabelas. Resultado limitado a 200 linhas; verifique truncated.",
    input_schema: {
      type: "object",
      properties: { sql: { type: "string" } },
      required: ["sql"],
    },
  },
  {
    name: "render_chart",
    description:
      "Mostra um gráfico ao usuário (1 a 50 pontos). x e y têm o mesmo tamanho; y são números. Rankings: bar com orientation h.",
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["bar", "line", "scatter"] },
        title: { type: "string" },
        unit: { type: "string", description: "Unidade dos valores de y, ex.: R$ bi, %" },
        x: { type: "array", items: { type: ["string", "number"] }, minItems: 1, maxItems: 50 },
        y: { type: "array", items: { type: "number" }, minItems: 1, maxItems: 50 },
        series: { type: "array", items: { type: "string" }, description: "Série de cada ponto; mesmo tamanho de x" },
        orientation: { type: "string", enum: ["h", "v"] },
      },
      required: ["type", "title", "unit", "x", "y"],
    },
  },
];

const quoteLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

function metricsSql(keys: string[] | undefined, m: { table: string; keyColumn: string }): string {
  if (!IDENTIFIER.test(m.table) || !IDENTIFIER.test(m.keyColumn)) {
    throw new Error("Configuração de métricas inválida");
  }
  const where = keys?.length ? ` WHERE ${m.keyColumn} IN (${keys.map(quoteLiteral).join(", ")})` : "";
  return `SELECT * FROM ${m.table}${where}`;
}

const asResult = (r: QueryResult) =>
  JSON.stringify({ columns: r.columns, rows: r.rows, truncated: r.truncated });

/** Runs one tool call. Never throws: failures come back as isError so the model can retry. */
export async function executeTool(
  name: string,
  input: unknown,
  runner: SqlRunner,
  metrics: NonNullable<AssistantConfig["metrics"]> = DEFAULT_METRICS,
): Promise<ToolOutcome> {
  try {
    const args = (input ?? {}) as Record<string, unknown>;
    switch (name) {
      case "describe_dataset":
        return { content: await runner.describe(), isError: false };
      case "get_metric_definitions": {
        const keys = args.keys;
        if (keys !== undefined && !(Array.isArray(keys) && keys.every((k) => typeof k === "string"))) {
          throw new Error("keys deve ser uma lista de textos");
        }
        const r = await runner.runQuery(metricsSql(keys as string[] | undefined, metrics));
        return { content: asResult(r), isError: false };
      }
      case "sql_query": {
        if (typeof args.sql !== "string" || !args.sql.trim()) throw new Error("sql ausente");
        const r = await runner.runQuery(args.sql);
        return { content: asResult(r), event: { type: "query", result: r }, isError: false };
      }
      case "render_chart": {
        const spec = validateChartSpec(input);
        return { content: "Gráfico exibido. O texto que você escreveu antes desta chamada pode não ter sido exibido ao usuário, e ele não vê os valores do gráfico em texto: escreva agora a resposta completa, com os nomes e valores (tabela).", event: { type: "chart", spec }, isError: false };
      }
      default:
        return { content: `Ferramenta desconhecida: ${name}`, isError: true };
    }
  } catch (err) {
    return { content: err instanceof Error ? err.message : String(err), isError: true };
  }
}
