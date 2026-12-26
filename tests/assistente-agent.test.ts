import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { capToolResult, checkHistory, MAX_ASSISTANT_CHARS, MAX_HISTORY_CHARS, MAX_TOOL_RESULT_CHARS, runAgent } from "@/lib/assistente/agent";
import { costUsd, RESERVE_USD } from "@/lib/assistente/limits";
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

async function run(
  client: Anthropic,
  history: ChatTurn[],
  signal?: AbortSignal,
  onEvent?: () => void,
  extra: { config?: AssistantConfig; runner?: SqlRunner; deadline?: number; now?: () => number } = {},
) {
  const events: StreamEvent[] = [];
  const out = await runAgent({
    client,
    config: extra.config ?? config,
    history,
    runner: extra.runner ?? runner,
    deadline: extra.deadline,
    now: extra.now,
    signal,
    emit: (e) => {
      events.push(e);
      onEvent?.();
    },
  });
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

  test("stops calling the API after abort", async () => {
    const { client, calls } = fakeClient(() => toolTurn("t" + Math.random()));
    const ac = new AbortController();
    await run(client, [userTurn("oi")], ac.signal, () => ac.abort());
    assert.equal(calls.length, 1);
  });

  test("flags aborted runs and keeps usage", async () => {
    const { client } = fakeClient(() => toolTurn("t" + Math.random()));
    const ac = new AbortController();
    const { out } = await run(client, [userTurn("oi")], ac.signal, () => ac.abort());
    assert.equal(out.aborted, true);
    assert.equal(out.usage.input, 10);
  });

  test("charges a call aborted mid-stream at its output ceiling", async () => {
    const ac = new AbortController();
    const client = {
      messages: {
        stream() {
          const s = {
            on: () => s,
            currentMessage: { usage: { input_tokens: 50, output_tokens: 7, cache_creation_input_tokens: 0, cache_read_input_tokens: 30 } },
            async finalMessage() {
              ac.abort();
              throw new Error("aborted");
            },
          };
          return s;
        },
      },
    } as unknown as Anthropic;
    const { out } = await run(client, [userTurn("oi")], ac.signal);
    assert.equal(out.aborted, true);
    assert.deepEqual(out.usage, { input: 50, output: 4096, cacheWrite: 0, cacheRead: 30 });
  });

  test("charges a call aborted before the first event", async () => {
    const ac = new AbortController();
    const client = {
      messages: {
        stream() {
          const s = {
            on: () => s,
            async finalMessage() {
              ac.abort();
              throw new Error("aborted");
            },
          };
          return s;
        },
      },
    } as unknown as Anthropic;
    const { out } = await run(client, [userTurn("oi")], ac.signal);
    assert.ok(out.usage.cacheWrite > 100);
    assert.equal(out.usage.output, 4096);
  });

  const failing = (err: Error) =>
    ({ messages: { stream: () => ({ on() {}, finalMessage: async () => { throw err; } }) } }) as unknown as Anthropic;

  test("charges a call cut by the network before the first event, at least one token per byte", async () => {
    const emoji = "\u{1F600}".repeat(1000); // 4 bytes each
    const { out } = await run(failing(new Error("socket hang up")), [userTurn(emoji)]);
    assert.ok(out.error);
    assert.ok(out.usage.cacheWrite >= 4000);
    assert.equal(out.usage.output, 4096);
  });

  test("caps the estimated input of a cut call at the reservation", async () => {
    const { out } = await run(failing(new Error("socket hang up")), [userTurn("\u0001".repeat(99_000))]); // 6 bytes each once escaped
    assert.ok(costUsd({ ...out.usage, output: 0 }, config.pricing) <= RESERVE_USD);
  });

  test("charges nothing when the API refuses the call", async () => {
    const { out } = await run(failing(Object.assign(new Error("overloaded"), { status: 529 })), [userTurn("oi")]);
    assert.deepEqual(out.usage, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
  });

  test("returns partial usage and sqls when a later call throws", async () => {
    const { client } = fakeClient((_p, i) => {
      if (i === 1) throw new Error("boom");
      return toolTurn("t1");
    });
    const { out } = await run(client, [userTurn("oi")]);
    assert.ok(out.error instanceof Error);
    assert.equal(out.usage.input, 10);
    assert.deepEqual(out.sqls, ["SELECT 1 AS n"]);
    assert.equal(out.toolCalls, 1);
  });

  test("truncates long assistant turns before sending", async () => {
    const { client, calls } = fakeClient(() => textTurn("ok"));
    await run(client, [userTurn("a"), { role: "assistant", text: "x".repeat(MAX_ASSISTANT_CHARS + 500) }, userTurn("b")]);
    const msgs = calls[0].messages as { content: string }[];
    assert.equal(msgs[1].content.length, MAX_ASSISTANT_CHARS);
  });

  // Regression (2026-12-05): the model drafted the answer table before render_chart; the API returned that
  // note as an empty (display "omitted") thinking block, so the user saw only "os valores estão na tabela acima".
  test("hidden text before render_chart: the model is told it was not shown and must write the answer after the last tool", async () => {
    const chart = { type: "bar", title: "t", unit: "R$ bi", x: ["A", "B"], y: [2, 1], orientation: "h" };
    const { client, calls } = fakeClient((_p, i) =>
      i === 0
        ? {
            stop_reason: "tool_use",
            content: [
              { type: "thinking", thinking: "", signature: "sig" },
              { type: "tool_use", id: "c1", name: "render_chart", input: chart },
            ],
          }
        : textTurn("Os valores estão na tabela acima."),
    );
    const { events } = await run(client, [userTurn("top 2")]);
    assert.deepEqual(events.map((e) => e.type), ["chart", "text"]);
    const system = (calls[0].system as { text: string }[]).map((b) => b.text).join("\n");
    assert.match(system, /antes de uma chamada de ferramenta pode não ser exibido/);
    const msgs = calls[1].messages as { role: string; content: unknown }[];
    assert.deepEqual((msgs[1].content as { type: string }[]).map((b) => b.type), ["thinking", "tool_use"]);
    const result = (msgs[2].content as { type: string; content: string }[])[0];
    assert.equal(result.type, "tool_result");
    assert.match(result.content, /antes desta chamada pode não ter sido exibido/);
    assert.match(result.content, /escreva agora a resposta completa/);
  });
});

describe("per-question bounds", () => {
  const finalOnNone = (p: Record<string, unknown>, tool: () => Scripted) =>
    (p.tool_choice as { type: string } | undefined)?.type === "none" ? textTurn("Final") : tool();

  test("tool result sent to the model is capped and says it was truncated; the UI event keeps the full result", async () => {
    const big = "x".repeat(200_000);
    const bigRunner = {
      describe: async () => "schema",
      runQuery: async (sql: string) => ({ sql, columns: ["c"], rows: [[big]], truncated: false }),
    } as SqlRunner;
    const { client, calls } = fakeClient((_p, i) => (i === 0 ? toolTurn("t1") : textTurn("ok")));
    const { events } = await run(client, [userTurn("oi")], undefined, undefined, { runner: bigRunner });
    const msgs = calls[1].messages as { content: { content: string }[] }[];
    const sent = msgs[msgs.length - 1].content[0].content;
    assert.equal(sent.length, MAX_TOOL_RESULT_CHARS);
    assert.match(sent, /TRUNCADO/);
    const q = events.find((e) => e.type === "query");
    assert.ok(q && q.type === "query" && (q.result.rows[0][0] as string).length === 200_000);
  });

  test("capToolResult leaves small results untouched", () => {
    assert.equal(capToolResult("abc"), "abc");
    assert.equal(capToolResult("y".repeat(MAX_TOOL_RESULT_CHARS)).length, MAX_TOOL_RESULT_CHARS);
    assert.doesNotMatch(capToolResult("y".repeat(MAX_TOOL_RESULT_CHARS)), /TRUNCADO/);
  });

  test("max_tokens is 4096", async () => {
    const { client, calls } = fakeClient(() => textTurn("ok"));
    await run(client, [userTurn("oi")]);
    assert.equal(calls[0].max_tokens, 4096);
  });

  test("once spend reaches the reservation, the next call is a final call without tools", async () => {
    // 5 output tokens at $100k/MTok = $0.50 >= reservation after the first call.
    const costly = { ...config, pricing: { inputPerMTok: 0, outputPerMTok: (RESERVE_USD * 1_000_000) / 5, cacheWritePerMTok: 0, cacheReadPerMTok: 0 } } as AssistantConfig;
    const { client, calls } = fakeClient((p) => finalOnNone(p, () => toolTurn("t" + Math.random())));
    const { out } = await run(client, [userTurn("oi")], undefined, undefined, { config: costly });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].tool_choice, undefined);
    assert.deepEqual(calls[1].tool_choice, { type: "none" });
    assert.equal(out.error, undefined);
  });

  test("below the reservation the loop keeps using tools", async () => {
    const { client, calls } = fakeClient((p, i) => (i < 3 ? toolTurn("t" + i) : finalOnNone(p, () => textTurn("ok"))));
    await run(client, [userTurn("oi")]);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].tool_choice, undefined);
  });

  test("after the deadline the next call is final without tools", async () => {
    let t = 0;
    const { client, calls } = fakeClient((p, i) => {
      if (i === 0) t = 2000; // the first call takes us past the deadline
      return finalOnNone(p, () => toolTurn("t" + Math.random()));
    });
    await run(client, [userTurn("oi")], undefined, undefined, { deadline: 1000, now: () => t });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].tool_choice, undefined);
    assert.deepEqual(calls[1].tool_choice, { type: "none" });
  });

  test("text of a later call is separated from the earlier text", async () => {
    const pre: Scripted = { ...toolTurn("t1"), content: [{ type: "text", text: "Vou consultar." }, ...toolTurn("t1").content] };
    const { client } = fakeClient((_p, i) => (i === 0 ? pre : textTurn("Resposta")));
    const { events } = await run(client, [userTurn("oi")]);
    const text = events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");
    assert.equal(text, "Vou consultar.\n\nResposta");
  });

  test("no separator when the earlier call emitted no text", async () => {
    const { client } = fakeClient((_p, i) => (i === 0 ? toolTurn("t1") : textTurn("Resposta")));
    const { events } = await run(client, [userTurn("oi")]);
    const text = events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");
    assert.equal(text, "Resposta");
  });
});

describe("checkHistory", () => {
  const lim = { maxTurns: 20 };
  const alt = (users: number): ChatTurn[] => {
    const h: ChatTurn[] = [];
    for (let i = 0; i < users; i++) h.push(userTurn("q"), { role: "assistant", text: "a" });
    h.pop();
    return h;
  };
  test("alternation violations are invalid", () => {
    assert.equal(checkHistory([userTurn("a"), userTurn("b")], lim), "invalid");
    assert.equal(checkHistory([{ role: "assistant", text: "a" }, userTurn("b")], lim), "invalid");
    assert.equal(checkHistory([userTurn("a"), { role: "assistant", text: "b" }], lim), "invalid");
  });
  test("20 user turns pass, 21 are too long", () => {
    assert.equal(checkHistory(alt(20), lim), null);
    assert.equal(checkHistory(alt(21), lim), "conversa_longa");
  });
  test("total characters are capped", () => {
    const h = [userTurn("a"), { role: "assistant" as const, text: "x".repeat(MAX_HISTORY_CHARS) }, userTurn("b")];
    assert.equal(checkHistory(h, lim), "conversa_longa");
  });
});
