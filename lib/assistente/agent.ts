// Domain-agnostic agent loop: streams text, runs tools, sums usage.
// Must not import anything BCB-specific; config and runner are passed in.
import type Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt } from "./prompt";
import type { SqlRunner } from "./sql";
import { executeTool, TOOLS } from "./tools";
import type { AssistantConfig, ChatTurn, StreamEvent } from "./types";

export type AgentUsage = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type AgentResult = { usage: AgentUsage; sqls: string[]; toolCalls: number };

const MAX_OUTPUT_TOKENS = 16000;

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
}): Promise<AgentResult> {
  const { client, config, history, runner, emit } = args;
  const usage: AgentUsage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const sqls: string[] = [];
  let toolCalls = 0;

  // Must happen before any API call.
  if (history.filter((t) => t.role === "user").length > config.limits.maxTurns) {
    emit({
      type: "error",
      code: "conversa_longa",
      message: "Esta conversa ficou longa demais. Inicie uma nova conversa para continuar.",
    });
    return { usage, sqls, toolCalls };
  }

  const system = buildSystemPrompt(config, await schemaFor(runner));
  const messages: Anthropic.MessageParam[] = history.map((t) => ({ role: t.role, content: t.text }));
  const max = config.limits.maxToolCalls;

  for (;;) {
    // After the budget is spent, keep `tools` (history contains tool blocks) but forbid calling them.
    const final = toolCalls >= max;
    const stream = client.messages.stream({
      model: config.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      tools: TOOLS,
      ...(final ? { tool_choice: { type: "none" as const } } : {}),
      messages,
    });
    stream.on("text", (delta) => emit({ type: "text", delta }));
    const msg = await stream.finalMessage();

    usage.input += msg.usage.input_tokens ?? 0;
    usage.output += msg.usage.output_tokens ?? 0;
    usage.cacheWrite += msg.usage.cache_creation_input_tokens ?? 0;
    usage.cacheRead += msg.usage.cache_read_input_tokens ?? 0;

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
        content: out.content,
        ...(out.isError ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }

  return { usage, sqls, toolCalls };
}
