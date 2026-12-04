// Thin adapter: wires assistente.config.ts into the domain-agnostic agent loop.
import Anthropic from "@anthropic-ai/sdk";
import { assistantConfig } from "@/assistente.config";
import { checkHistory, runAgent } from "@/lib/assistente/agent";
import { getSqlRunner } from "@/lib/assistente/sql";
import type { ChatTurn, StreamEvent } from "@/lib/assistente/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TURN_CHARS = 4000;

let client: Anthropic | undefined;
let runnerPromise: ReturnType<typeof getSqlRunner> | undefined;

function parseHistory(body: unknown): ChatTurn[] | null {
  const h = (body as { history?: unknown } | null)?.history;
  if (!Array.isArray(h) || h.length === 0) return null;
  for (const t of h) {
    const turn = t as { role?: unknown; text?: unknown };
    if (turn?.role !== "user" && turn?.role !== "assistant") return null;
    if (typeof turn.text !== "string" || !turn.text.trim()) return null;
    // Assistant turns are truncated by runAgent, not rejected.
    if (turn.role === "user" && turn.text.length > MAX_TURN_CHARS) return null;
  }
  const turns = h as ChatTurn[];
  // Alternation/ends-with-user violations are 400; "too long" is reported by runAgent as conversa_longa.
  return checkHistory(turns, assistantConfig.limits) === "invalid" ? null : turns;
}

// TODO(Task 9): replace with real IP/daily/monthly limit checks. Returns an error event to block, or null to allow.
async function guard(): Promise<Extract<StreamEvent, { type: "error" }> | null> {
  return null;
}

export async function POST(req: Request) {
  // Malformed input is a client bug, not an assistant failure: plain 400 before any stream starts.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }
  const history = parseHistory(body);
  if (!history) return Response.json({ error: "history inválido" }, { status: 400 });

  const blocked = await guard();
  const enc = new TextEncoder();
  let closed = false;
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: StreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
        } catch {
          closed = true;
        }
      };
      try {
        if (blocked) {
          emit(blocked);
        } else {
          client ??= new Anthropic(); // reads ANTHROPIC_API_KEY
          runnerPromise ??= getSqlRunner(assistantConfig.tables);
          const runner = await runnerPromise;
          const r = await runAgent({ client, config: assistantConfig, history, runner, emit, signal: abort.signal });
          console.info("[assistente] usage", JSON.stringify({ ...r.usage, toolCalls: r.toolCalls, ok: !r.error }));
          if (r.error) throw r.error;
        }
      } catch (err) {
        // Log the class/status only: never the key or a raw stack to the client.
        console.error("[assistente]", err instanceof Error ? err.name : "erro", (err as { status?: number })?.status ?? "");
        emit({ type: "error", code: "interno", message: "Não foi possível concluir a resposta agora. Tente novamente em instantes." });
      }
      emit({ type: "done" });
      if (!closed) controller.close();
    },
    cancel() {
      closed = true;
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
