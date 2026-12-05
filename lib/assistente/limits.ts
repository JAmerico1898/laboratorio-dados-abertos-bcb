// Domain-agnostic cost/abuse boundary: per-IP daily limit, global USD/day and USD/month
// budgets, and an anonymous log. Config, redis and clock are injected.
import { createHash, randomUUID } from "node:crypto";
import type { AgentUsage } from "./agent";
import type { AssistantConfig, StreamEvent } from "./types";

/** The few Redis commands the budget and the log need. */
export interface RedisLike {
  get(key: string): Promise<unknown>;
  incr(key: string): Promise<number>;
  incrbyfloat(key: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  set(key: string, value: string, opts: { ex: number }): Promise<unknown>;
}

export type LogEntry = {
  question: string;
  sqls: string[];
  ok: boolean;
  aborted?: boolean;
  usage: AgentUsage;
  ms: number;
};

type ErrorEvent = Extract<StreamEvent, { type: "error" }>;
/** Buckets a check() reserved against; record() must settle exactly these, even across midnight/month end. */
export type Reservation = { type: "reserved"; dayKey: string; monthKey: string };

const DAY = 86400;
const TTL_DAY_TOTAL = 2 * DAY;
const TTL_MONTH_TOTAL = 40 * DAY;
const TTL_LOG = 90 * DAY; // 7776000
/** Estimated cost held per admitted question; record() reconciles it with the real cost. */
export const RESERVE_USD = 0.25;
const TZ = "America/Sao_Paulo";

export function costUsd(u: AgentUsage, p: AssistantConfig["pricing"]): number {
  return (
    (u.input * p.inputPerMTok + u.output * p.outputPerMTok + u.cacheWrite * p.cacheWritePerMTok + u.cacheRead * p.cacheReadPerMTok) /
    1_000_000
  );
}

/** Missing salt is only tolerated outside production (dev default); in production it must fail closed. */
export function resolveSalt(salt: string | undefined, nodeEnv: string | undefined): string | undefined {
  if (salt) return salt;
  return nodeEnv === "production" ? undefined : "dev-only-salt";
}

const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
function saoPauloDate(d: Date): { day: string; month: string } {
  const day = fmt.format(d); // YYYY-MM-DD
  return { day, month: day.slice(0, 7) };
}

const err = (code: ErrorEvent["code"], message: string): ErrorEvent => ({ type: "error", code, message });
const INTERNO = err("interno", "Não foi possível verificar o limite de uso agora. Tente novamente em instantes.");

export function createLimits(
  redis: RedisLike,
  config: AssistantConfig,
  now: () => Date,
  opts: { salt: string | undefined },
) {
  const hashIp = (ip: string) => createHash("sha256").update(ip + (opts.salt ?? "")).digest("hex");

  return {
    /** Returns an error event to block, or a reservation to allow. Any failure blocks (fail closed). */
    async check(ip: string): Promise<ErrorEvent | Reservation> {
      if (!opts.salt) return INTERNO;
      try {
        const { day, month } = saoPauloDate(now());
        // Budgets first so an exhausted service does not burn the visitor's IP quota.
        const m = Number(await redis.get(`assistente:usd:mes:${month}`)) || 0;
        if (m >= config.limits.usdPerMonth) return err("limite_mes", "O assistente atingiu o limite de uso deste mês.");
        const d = Number(await redis.get(`assistente:usd:dia:${day}`)) || 0;
        if (d >= config.limits.usdPerDay) return err("limite_dia", "O assistente atingiu o limite de uso de hoje. Volte amanhã.");
        // Own counter (not a UTC-bucketed limiter) so the IP day also rolls over at Sao Paulo midnight.
        const ipKey = `assistente:ip:${day}:${hashIp(ip)}`;
        const n = await redis.incr(ipKey);
        if (n === 1) await redis.expire(ipKey, TTL_DAY_TOTAL);
        if (n > config.limits.ipPerDay) {
          return err("limite_ip", `Você atingiu o limite de ${config.limits.ipPerDay} perguntas de hoje. Volte amanhã.`);
        }
        // Reserve atomically and re-check on the returned totals, so concurrent requests cannot all slip past the reads.
        const dayKey = `assistente:usd:dia:${day}`;
        const monthKey = `assistente:usd:mes:${month}`;
        const dayAfter = await redis.incrbyfloat(dayKey, RESERVE_USD);
        const monthAfter = await redis.incrbyfloat(monthKey, RESERVE_USD);
        await redis.expire(dayKey, TTL_DAY_TOTAL);
        await redis.expire(monthKey, TTL_MONTH_TOTAL);
        const overMonth = monthAfter > config.limits.usdPerMonth;
        if (overMonth || dayAfter > config.limits.usdPerDay) {
          await redis.incrbyfloat(dayKey, -RESERVE_USD);
          await redis.incrbyfloat(monthKey, -RESERVE_USD);
          return overMonth
            ? err("limite_mes", "O assistente atingiu o limite de uso deste mês.")
            : err("limite_dia", "O assistente atingiu o limite de uso de hoje. Volte amanhã.");
        }
        return { type: "reserved", dayKey, monthKey };
      } catch (e) {
        console.error("[assistente] limits.check", e instanceof Error ? e.name : "erro");
        return INTERNO;
      }
    },

    /**
     * Must follow every check() that returned a reservation: adds the real cost minus the reservation to the
     * reserved day/month buckets (not "today"), and writes the anonymous log entry.
     */
    async record(ip: string, entry: LogEntry, reservation: Reservation): Promise<void> {
      const t = now();
      const { dayKey, monthKey } = reservation;
      const cost = costUsd(entry.usage, config.pricing);
      const delta = cost - RESERVE_USD;
      await redis.incrbyfloat(dayKey, delta);
      await redis.expire(dayKey, TTL_DAY_TOTAL);
      await redis.incrbyfloat(monthKey, delta);
      await redis.expire(monthKey, TTL_MONTH_TOTAL);
      const log = {
        ts: t.toISOString(),
        ipHash: hashIp(ip),
        question: entry.question,
        sqls: entry.sqls,
        ok: entry.ok,
        ...(entry.aborted ? { aborted: true } : {}),
        usage: entry.usage,
        costUsd: cost,
        ms: entry.ms,
      };
      await redis.set(`assistente:log:${t.toISOString()}:${randomUUID().slice(0, 8)}`, JSON.stringify(log), { ex: TTL_LOG });
    },
  };
}
