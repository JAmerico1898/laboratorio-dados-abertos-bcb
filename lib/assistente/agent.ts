// Domain-agnostic agent loop: streams text, runs tools, sums usage.
// Must not import anything BCB-specific; config and runner are passed in.
import type Anthropic from "@anthropic-ai/sdk";
import { costUsd, RESERVE_USD } from "./limits";
import { buildSystemPrompt } from "./prompt";
import type { SqlRunner } from "./sql";
import { executeTool, TOOLS } from "./tools";
import type { AssistantConfig, ChatTurn, StreamEvent } from "./types";

export type AgentUsage = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type AgentResult = {
  usage: AgentUsage;
  sqls: string[];
  toolCalls: number;
  /** Set when an API call failed partway; usage/sqls hold what was spent before that. */
  error?: unknown;
  /** Set when the client disconnected; usage holds calls made before the abort. */
  aborted?: boolean;
};

type ApiUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

const MAX_OUTPUT_TOKENS = 4096;
/** Tool result content sent to the model is capped (the UI query event keeps the full result). */
export const MAX_TOOL_RESULT_CHARS = 32_768;
const TRUNCATION_NOTE =
  "\n[RESULTADO TRUNCADO: a saída excedeu o limite e foi cortada. Refine a consulta: menos linhas e colunas, agregue ou use LIMIT.]";

/** Caps tool output to MAX_TOOL_RESULT_CHARS in total, ending with a note telling the model it was cut. */
export function capToolResult(content: string): string {
  if (content.length <= MAX_TOOL_RESULT_CHARS) return content;
  return content.slice(0, MAX_TOOL_RESULT_CHARS - TRUNCATION_NOTE.length) + TRUNCATION_NOTE;
}
/** Longer earlier answers are truncated before being sent back to the model. */
export const MAX_ASSISTANT_CHARS = 8000;
export const MAX_HISTORY_CHARS = 100_000;

/**
 * Pure structural check of a history that already has the right shape.
 * "invalid": must alternate, start and end with a user turn (HTTP 400).
 * "conversa_longa": too many turns or too many characters.
 */
export function checkHistory(
  history: ChatTurn[],
  limits: { maxTurns: number },
): "invalid" | "conversa_longa" | null {
  if (history.length === 0) return "invalid";
  for (let i = 0; i < history.length; i++) {
    if (history[i].role !== (i % 2 === 0 ? "user" : "assistant")) return "invalid";
  }
  if (history[history.length - 1].role !== "user") return "invalid";
  const users = history.filter((t) => t.role === "user").length;
  if (users > limits.maxTurns || history.length > 2 * limits.maxTurns - 1) return "conversa_longa";
  const chars = history.reduce((n, t) => n + t.text.length, 0);
  return chars > MAX_HISTORY_CHARS ? "conversa_longa" : null;
}

// The schema text is static per runner; describe() once, not per request.
const schemaCache = new WeakMap<SqlRunner, Promise<string>>();
function schemaFor(runner: SqlRunner): Promise<string> {
  let p = schemaCache.get(runner);
  if (!p) {
    p = runner.describe();
    schemaCache.set(runner, p);
    p.catch(() => schemaCache.delete(runner));
  }
  return p;
}

export async function runAgent(args: {
  client: Anthropic;
  config: AssistantConfig;
  history: ChatTurn[];
  runner: SqlRunner;
  emit: (e: StreamEvent) => void;
  signal?: AbortSignal;
  /** Epoch ms after which no new tool round starts: the next call is the final, tool-less answer. */
  deadline?: number;
  now?: () => number;
}): Promise<AgentResult> {
  const { client, config, history, runner, emit, signal, deadline } = args;
  const now = args.now ?? Date.now;
  const usage: AgentUsage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const sqls: string[] = [];
  let toolCalls = 0;
  // The call currently streaming: billed even if it never finishes (abort or error).
  let inflight: { currentMessage?: { usage?: ApiUsage } } | undefined;
  let inflightInput = 0;
  const addUsage = (u: ApiUsage | undefined) => {
    usage.input += u?.input_tokens ?? 0;
    usage.output += u?.output_tokens ?? 0;
    usage.cacheWrite += u?.cache_creation_input_tokens ?? 0;
    usage.cacheRead += u?.cache_read_input_tokens ?? 0;
  };

  // Must happen before any API call.
  const problem = checkHistory(history, config.limits);
  if (problem) {
    emit(
      problem === "conversa_longa"
        ? {
            type: "error",
            code: "conversa_longa",
            message: "Esta conversa ficou longa demais. Inicie uma nova conversa para continuar.",
          }
        : { type: "error", code: "interno", message: "Histórico de conversa inválido." },
    );
    return { usage, sqls, toolCalls };
  }

  try {
    await loop();
  } catch (err) {
    // The stream reports output tokens only at the end, so an interrupted call is charged at its ceiling;
    // cut before the first event (abort or network), not even the input is known and its upper bound is charged.
    // Only an HTTP status proves that the API refused the call, so nothing was billed.
    const partial = inflight?.currentMessage?.usage;
    const refused = typeof (err as { status?: unknown } | null)?.status === "number";
    if (inflight && (partial || !refused)) {
      addUsage({ ...(partial ?? { cache_creation_input_tokens: inflightInput }), output_tokens: MAX_OUTPUT_TOKENS });
    }
    if (!signal?.aborted) return { usage, sqls, toolCalls, error: err };
  }
  return { usage, sqls, toolCalls, ...(signal?.aborted ? { aborted: true } : {}) };

  async function loop() {
  const system = buildSystemPrompt(config, await schemaFor(runner));
  const messages: Anthropic.MessageParam[] = history.map((t) => ({
    role: t.role,
    content: t.role === "assistant" ? t.text.slice(0, MAX_ASSISTANT_CHARS) : t.text,
  }));
  const max = config.limits.maxToolCalls;

  let emittedText = false;

  for (;;) {
    if (signal?.aborted) return;
    // Out of tool calls, past the per-question spend (the limits reservation) or past the deadline:
    // keep `tools` (history contains tool blocks) but forbid calling them.
    const final =
      toolCalls >= max ||
      costUsd(usage, config.pricing) >= RESERVE_USD ||
      (deadline !== undefined && now() >= deadline);
    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system,
        tools: TOOLS,
        ...(final ? { tool_choice: { type: "none" as const } } : {}),
        messages,
      },
      { signal },
    );
    // Text of a later call must not run into the previous call's text.
    let separate = emittedText;
    stream.on("text", (delta) => {
      if (separate) emit({ type: "text", delta: "\n\n" });
      separate = false;
      emittedText = true;
      emit({ type: "text", delta });
    });
    inflight = stream;
    // A token is at least one byte. Capped at the reservation, so odd text cannot inflate the shared budget either.
    inflightInput = Math.min(
      Buffer.byteLength(JSON.stringify([system, TOOLS, messages])),
      Math.floor((RESERVE_USD * 1_000_000) / config.pricing.cacheWritePerMTok),
    );
    const msg = await stream.finalMessage();
    inflight = undefined;
    addUsage(msg.usage);

    // Replay the content unchanged (thinking blocks included).
    messages.push({ role: "assistant", content: msg.content });
    if (msg.stop_reason !== "tool_use" || final) break;

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of msg.content) {
      if (block.type !== "tool_use") continue;
      if (toolCalls >= max) {
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: "Limite de consultas atingido; responda com o que já foi obtido.",
          is_error: true,
        });
        continue;
      }
      toolCalls++;
      const out = await executeTool(block.name, block.input, runner, config.metrics);
      if (out.event) {
        emit(out.event);
        if (out.event.type === "query") sqls.push(out.event.result.sql);
      }
      results.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: capToolResult(out.content),
        ...(out.isError ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }
  }
}
