import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "@/lib/assistente/agent";
import type { SqlRunner } from "@/lib/assistente/sql";
import type { AssistantConfig, ChatTurn, StreamEvent } from "@/lib/assistente/types";

type Scripted = {
  content: Record<string, unknown>[];
  stop_reason: "tool_use" | "end_turn";
  usage?: Partial<Record<"input_tokens" | "output_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens", number>>;
};

const config = {
  name: "t",
  model: "test-model",
  tables: {},
  domainPrompt: "dom",
  examples: [],
  limits: { ipPerDay: 1, usdPerDay: 1, usdPerMonth: 1, maxTurns: 20, maxToolCalls: 8 },
  pricing: { inputPerMTok: 1, outputPerMTok: 1, cacheWritePerMTok: 1, cacheReadPerMTok: 1 },
  footerNotice: "",
} as AssistantConfig;

const runner: SqlRunner = {
  describe: async () => "schema",
  runQuery: async (sql: string) => ({ sql, columns: ["n"], rows: [[1]], truncated: false }),
} as SqlRunner;

const toolTurn = (id: string): Scripted => ({
  stop_reason: "tool_use",
  content: [{ type: "tool_use", id, name: "sql_query", input: { sql: "SELECT 1 AS n" } }],
  usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 0 },
});
const textTurn = (text: string): Scripted => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text }],
  usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 },
});

function fakeClient(next: (params: Record<string, unknown>, call: number) => Scripted) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    messages: {
      stream(params: Record<string, unknown>) {
        const idx = calls.length;
        calls.push(structuredClone(params));
        const msg = next(params, idx);
        const handlers: ((t: string) => void)[] = [];
        const s = {
          on(ev: string, cb: (t: string) => void) {
            if (ev === "text") handlers.push(cb);
            return s;
          },
          async finalMessage() {
            for (const b of msg.content) if (b.type === "text") handlers.forEach((h) => h(b.text as string));
            return { content: msg.content, stop_reason: msg.stop_reason, usage: msg.usage ?? {} };
          },
        };
        return s;
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}

const userTurn = (text: string): ChatTurn => ({ role: "user", text });

async function run(client: Anthropic, history: ChatTurn[]) {
  const events: StreamEvent[] = [];
  const out = await runAgent({ client, config, history, runner, emit: (e) => events.push(e) });
  return { events, out };
}

describe("runAgent", () => {
  test("executes tool then answers", async () => {
    const { client } = fakeClient((_p, i) => (i === 0 ? toolTurn("t1") : textTurn("Resposta")));
    const { events, out } = await run(client, [userTurn("oi")]);
    assert.deepEqual(events.map((e) => e.type), ["query", "text"]);
    assert.equal(out.toolCalls, 1);
    assert.deepEqual(out.sqls, ["SELECT 1 AS n"]);
  });

  test("stops at 8 tool calls and forces a final answer without tools", async () => {
    const { client, calls } = fakeClient((p) => {
      const tc = p.tool_choice as { type: string } | undefined;
      return tc?.type === "none" ? textTurn("Final") : toolTurn("t" + Math.random());
    });
    const { events, out } = await run(client, [userTurn("oi")]);
    assert.equal(out.toolCalls, 8);
    assert.equal(calls.length, 9);
    assert.deepEqual(calls[8].tool_choice, { type: "none" });
    assert.equal(events.filter((e) => e.type === "text").length, 1);
  });

  test("every tool_use gets a tool_result, errors flagged", async () => {
    const { client, calls } = fakeClient((_p, i) =>
      i === 0
        ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "x", name: "nope", input: {} }] }
        : textTurn("ok"),
    );
    await run(client, [userTurn("oi")]);
    const msgs = calls[1].messages as { role: string; content: unknown }[];
    const last = msgs[msgs.length - 1];
    assert.equal(last.role, "user");
    assert.deepEqual((last.content as Record<string, unknown>[]).map((b) => [b.tool_use_id, b.is_error]), [["x", true]]);
  });

  test("sums usage across calls", async () => {
    const { client } = fakeClient((_p, i) => (i === 0 ? toolTurn("t1") : textTurn("ok")));
    const { out } = await run(client, [userTurn("oi")]);
    assert.deepEqual(out.usage, { input: 20, output: 10, cacheWrite: 100, cacheRead: 100 });
  });

  test("rejects long conversation without calling the client", async () => {
    const { client, calls } = fakeClient(() => textTurn("x"));
    const history: ChatTurn[] = [];
    for (let i = 0; i < 21; i++) history.push(userTurn("q"), { role: "assistant", text: "a" });
    history.push(userTurn("q"));
    const { events } = await run(client, history);
    assert.equal(calls.length, 0);
    assert.equal(events.length, 1);
    assert.ok(events[0].type === "error" && events[0].code === "conversa_longa");
  });
});
