// Thin adapter: wires assistente.config.ts into the domain-agnostic agent loop.
import Anthropic from "@anthropic-ai/sdk";
import { after } from "next/server";
import { Redis } from "@upstash/redis";
import { assistantConfig } from "@/assistente.config";
import { checkHistory, runAgent } from "@/lib/assistente/agent";
import { costUsd, createLimits, resolveSalt, type Reservation } from "@/lib/assistente/limits";
import { getSqlRunner } from "@/lib/assistente/sql";
import type { ChatTurn, StreamEvent } from "@/lib/assistente/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 300 s is the default and the maximum on Vercel Hobby (Fluid compute) and within Pro limits, so it is valid on any plan.
// after() (reconcile + log) stops at maxDuration, so the agent must finish well before it.
export const maxDuration = 300;
// No new tool round after this; the final call (<= 4096 tokens, about a minute) plus after() fit in the remaining time.
const LOOP_DEADLINE_MS = 180_000;

const MAX_TURN_CHARS = 4000;

let client: Anthropic | undefined;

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

// Adapter: Redis client and IP extraction live here; the core only sees RedisLike.
let limits: ReturnType<typeof createLimits> | undefined;
function getLimits() {
  limits ??= createLimits(
    new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN }),
    assistantConfig,
    () => new Date(),
    { salt: resolveSalt(process.env.ASSISTENTE_IP_SALT, process.env.NODE_ENV) },
  );
  return limits;
}

// On Vercel x-forwarded-for is set by the platform, so its first entry is the client IP.
// Do not trust it on other hosts: a client can send it directly.
function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || req.headers.get("x-real-ip")?.trim() || "unknown";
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

  const ip = clientIp(req);
  const started = Date.now();
  let blocked: StreamEvent | null = null;
  let reservation: Reservation | null = null;
  try {
    const r = await getLimits().check(ip);
    if (r.type === "reserved") reservation = r;
    else blocked = r;
  } catch (e) {
    // Fail closed: construction/Redis problems refuse the request before the agent runs.
    console.error("[assistente] limits", e instanceof Error ? e.name : "erro");
    blocked = { type: "error", code: "interno", message: "Não foi possível verificar o limite de uso agora. Tente novamente em instantes." };
  }
  // check() reserved budget iff it returned a reservation; that reservation must always be reconciled by record(),
  // including zero-spend paths. record runs in after() so it still finishes once the client disconnects.
  const zero = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let outcome: Omit<Parameters<ReturnType<typeof createLimits>["record"]>[1], "ms"> = {
    question: history[history.length - 1].text.slice(0, 2000),
    sqls: [],
    ok: false,
    usage: zero,
  };
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  if (reservation) {
    const reserved = reservation;
    after(async () => {
      await finished;
      try {
        await getLimits().record(ip, { ...outcome, ms: Date.now() - started }, reserved);
      } catch (e) {
        console.error("[assistente] limits.record", e instanceof Error ? e.name : "erro");
      }
    });
  }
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
          // getSqlRunner caches per tables map and evicts a rejected promise, so a transient failure can retry.
          const runner = await getSqlRunner(assistantConfig.tables);
          const r = await runAgent({
            client,
            config: assistantConfig,
            history,
            runner,
            emit,
            signal: abort.signal,
            deadline: started + LOOP_DEADLINE_MS,
          });
          console.info("[assistente] usage", JSON.stringify({ ...r.usage, toolCalls: r.toolCalls, ok: !r.error, aborted: !!r.aborted }));
          outcome = { ...outcome, sqls: r.sqls, ok: !r.error && !r.aborted, ...(r.aborted ? { aborted: true } : {}), usage: r.usage };
          // Eval-only: lets qa/assistente/run-evals.mts compute per-question cost. Never set in production.
          if (process.env.ASSISTENTE_EVAL === "1") emit({ type: "usage", usd: costUsd(r.usage, assistantConfig.pricing) });
          if (r.error) throw r.error;
        }
      } catch (err) {
        // Log the class/status only: never the key or a raw stack to the client.
        console.error("[assistente]", err instanceof Error ? err.name : "erro", (err as { status?: number })?.status ?? "");
        emit({ type: "error", code: "interno", message: "Não foi possível concluir a resposta agora. Tente novamente em instantes." });
      }
      finish();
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
