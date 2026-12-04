// Domain-agnostic core types for the data assistant.
// Must not import anything BCB-specific (lib/data.ts, lib/constants.ts, ...).

export interface AssistantConfig {
  name: string;
  model: string;
  /** Table name -> absolute parquet path. */
  tables: Record<string, string>;
  /** Domain-specific rules appended to the core system prompt (pt-BR). */
  domainPrompt: string;
  /** Dictionary table read by get_metric_definitions. Defaults to metricas / metrica. */
  metrics?: { table: string; keyColumn: string };
  /** Clickable example questions. */
  examples: string[];
  limits: {
    ipPerDay: number;
    usdPerDay: number;
    usdPerMonth: number;
    maxTurns: 20;
    maxToolCalls: 8;
  };
  /** USD per million tokens. */
  pricing: {
    inputPerMTok: number;
    outputPerMTok: number;
    cacheWritePerMTok: number;
    cacheReadPerMTok: number;
  };
  footerNotice: string;
}

export type ChartSpec = {
  type: "bar" | "line" | "scatter";
  title: string;
  unit: string;
  x: (string | number)[];
  y: number[];
  series?: string[];
  orientation?: "h" | "v";
};

export type QueryResult = {
  sql: string;
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
};

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "query"; result: QueryResult }
  | { type: "chart"; spec: ChartSpec }
  | {
      type: "error";
      code: "limite_ip" | "limite_dia" | "limite_mes" | "conversa_longa" | "interno";
      message: string;
    }
  /** Only sent when the server runs with ASSISTENTE_EVAL=1 (eval runner cost measurement). */
  | { type: "usage"; usd: number }
  | { type: "done" };

export type ChatTurn = { role: "user" | "assistant"; text: string };
