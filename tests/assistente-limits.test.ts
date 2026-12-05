import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { costUsd, createLimits, resolveSalt, RESERVE_USD, type RedisLike, type Reservation } from "@/lib/assistente/limits";
import type { AssistantConfig } from "@/lib/assistente/types";

const config = {
  name: "t",
  model: "m",
  tables: {},
  domainPrompt: "",
  examples: [],
  limits: { ipPerDay: 20, usdPerDay: 10, usdPerMonth: 100, maxTurns: 20, maxToolCalls: 8 },
  pricing: { inputPerMTok: 2, outputPerMTok: 10, cacheWritePerMTok: 2.5, cacheReadPerMTok: 0.1 },
  footerNotice: "",
} as AssistantConfig;

const usage = { input: 1_000_000, output: 500_000, cacheWrite: 200_000, cacheRead: 3_000_000 };
// 2 + 5 + 0.5 + 0.3
const USAGE_COST = 7.8;

function fakeRedis() {
  const store = new Map<string, string>();
  const ttl = new Map<string, number>();
  const redis: RedisLike & { failing?: boolean } = {
    async get(k) {
      if (redis.failing) throw new Error("down");
      return store.get(k) ?? null;
    },
    async incr(k) {
      if (redis.failing) throw new Error("down");
      const v = Number(store.get(k) ?? 0) + 1;
      store.set(k, String(v));
      return v;
    },
    async incrbyfloat(k, n) {
      if (redis.failing) throw new Error("down");
      const v = Number(store.get(k) ?? 0) + n;
      store.set(k, String(v));
      return v;
    },
    async expire(k, s) {
      ttl.set(k, s);
      return 1;
    },
    async set(k, v, o) {
      store.set(k, v);
      ttl.set(k, o.ex);
      return "OK";
    },
  };
  return { redis, store, ttl };
}

const at = (iso: string) => () => new Date(iso);
const passed = (r: { type: string }): r is Reservation => r.type === "reserved";
const entry = (o: object = {}) => ({ question: "q", sqls: ["SELECT 1"], ok: true, usage, ms: 5, ...o });

describe("limits", () => {
  test("costUsd matches hand-computed value", () => {
    assert.equal(Math.round(costUsd(usage, config.pricing) * 1e6) / 1e6, USAGE_COST);
  });

  test("blocks 21st question from same ip", async () => {
    const { redis } = fakeRedis();
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    for (let i = 0; i < 20; i++) assert.ok(passed(await l.check("1.2.3.4")));
    const e = await l.check("1.2.3.4");
    assert.ok(e.type === "error" && e.code === "limite_ip");
    assert.equal((e as { message: string }).message, "Você atingiu o limite de 20 perguntas de hoje. Volte amanhã.");
    assert.ok(passed(await l.check("9.9.9.9")));
  });

  test("blocks when day total >= 10", async () => {
    const { redis, store } = fakeRedis();
    store.set("assistente:usd:dia:2026-12-04", "10");
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const e = await l.check("1.2.3.4");
    assert.ok(e.type === "error" && e.code === "limite_dia");
    assert.equal((e as { message: string }).message, "O assistente atingiu o limite de uso de hoje. Volte amanhã.");
  });

  test("blocks when month total >= 100", async () => {
    const { redis, store } = fakeRedis();
    store.set("assistente:usd:mes:2026-12", "100");
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const e = await l.check("1.2.3.4");
    assert.ok(e.type === "error" && e.code === "limite_mes");
    assert.equal((e as { message: string }).message, "O assistente atingiu o limite de uso deste mês.");
  });

  test("budget-exhausted service does not consume ip quota", async () => {
    const { redis, store } = fakeRedis();
    store.set("assistente:usd:dia:2026-12-04", "10");
    const l = createLimits(redis, { ...config, limits: { ...config.limits, ipPerDay: 1 } }, at("2026-12-04T15:00:00Z"), { salt: "s" });
    await l.check("1.2.3.4");
    store.delete("assistente:usd:dia:2026-12-04");
    assert.ok(passed(await l.check("1.2.3.4")));
  });

  const near = (k: string, store: Map<string, string>, v: number) => Math.abs(Number(store.get(k)) - v) < 1e-9;

  test("day key rolls over at midnight Sao Paulo", async () => {
    const { redis, store, ttl } = fakeRedis();
    const mk = (iso: string) => createLimits(redis, config, at(iso), { salt: "s" });
    for (const iso of ["2026-12-05T02:59:00Z", "2026-12-05T03:01:00Z"]) {
      const l = mk(iso);
      const r = await l.check("1.2.3.4");
      assert.ok(passed(r));
      await l.record("1.2.3.4", entry(), r);
    }
    assert.ok(near("assistente:usd:dia:2026-12-04", store, USAGE_COST));
    assert.ok(near("assistente:usd:dia:2026-12-05", store, USAGE_COST));
    assert.equal(ttl.get("assistente:usd:dia:2026-12-04"), 2 * 86400);
    assert.equal(ttl.get("assistente:usd:mes:2026-12"), 40 * 86400);
  });

  test("record settles the reserved day, not the current one, across midnight", async () => {
    const { redis, store } = fakeRedis();
    const r = await createLimits(redis, config, at("2026-12-05T02:59:00Z"), { salt: "s" }).check("1.2.3.4"); // 23:59 on 12-04
    assert.ok(passed(r));
    await createLimits(redis, config, at("2026-12-05T03:01:00Z"), { salt: "s" }).record("1.2.3.4", entry(), r); // 00:01 on 12-05
    assert.ok(near("assistente:usd:dia:2026-12-04", store, USAGE_COST));
    assert.equal(store.has("assistente:usd:dia:2026-12-05"), false);
  });

  test("record settles the reserved month across month end", async () => {
    const { redis, store } = fakeRedis();
    const r = await createLimits(redis, config, at("2026-12-01T02:59:00Z"), { salt: "s" }).check("1.2.3.4"); // 23:59 on 11-30
    assert.ok(passed(r));
    await createLimits(redis, config, at("2026-12-01T03:01:00Z"), { salt: "s" }).record("1.2.3.4", entry(), r);
    assert.ok(near("assistente:usd:mes:2026-11", store, USAGE_COST));
    assert.equal(store.has("assistente:usd:mes:2026-12"), false);
  });

  test("fails closed when redis throws", async () => {
    const { redis } = fakeRedis();
    redis.failing = true;
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const e = await l.check("1.2.3.4");
    assert.ok(e.type === "error" && e.code === "interno");
  });

  test("ip counter rolls over at midnight Sao Paulo", async () => {
    const { redis } = fakeRedis();
    const cfg = { ...config, limits: { ...config.limits, ipPerDay: 1 } };
    const mk = (iso: string) => createLimits(redis, cfg, at(iso), { salt: "s" });
    assert.ok(passed(await mk("2026-12-05T02:59:00Z").check("1.2.3.4")));
    const blocked = await mk("2026-12-05T02:59:30Z").check("1.2.3.4");
    assert.ok(blocked.type === "error" && blocked.code === "limite_ip");
    assert.ok(passed(await mk("2026-12-05T03:01:00Z").check("1.2.3.4")));
  });

  test("two concurrent checks near the cap: only one passes", async () => {
    const { redis, store } = fakeRedis();
    store.set("assistente:usd:dia:2026-12-04", "9.6");
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const [a, b] = await Promise.all([l.check("1.1.1.1"), l.check("2.2.2.2")]);
    assert.equal([a, b].filter(passed).length, 1);
    assert.ok([a, b].some((x) => x.type === "error" && x.code === "limite_dia"));
    assert.ok(Math.abs(Number(store.get("assistente:usd:dia:2026-12-04")) - 9.85) < 1e-9);
  });

  test("record reconciles reservation with actual cost", async () => {
    const { redis, store } = fakeRedis();
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const r = await l.check("1.1.1.1");
    assert.ok(passed(r));
    assert.ok(Math.abs(Number(store.get("assistente:usd:dia:2026-12-04")) - RESERVE_USD) < 1e-9);
    await l.record("1.1.1.1", entry(), r);
    assert.ok(Math.abs(Number(store.get("assistente:usd:dia:2026-12-04")) - USAGE_COST) < 1e-9);
    assert.ok(Math.abs(Number(store.get("assistente:usd:mes:2026-12")) - USAGE_COST) < 1e-9);
  });

  test("zero-spend record refunds the reservation fully", async () => {
    const { redis, store } = fakeRedis();
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const r = await l.check("1.1.1.1");
    assert.ok(passed(r));
    await l.record("1.1.1.1", entry({ usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, sqls: [] }), r);
    assert.ok(Math.abs(Number(store.get("assistente:usd:dia:2026-12-04"))) < 1e-9);
    assert.ok(Math.abs(Number(store.get("assistente:usd:mes:2026-12"))) < 1e-9);
  });

  test("fails closed when salt missing in production", async () => {
    const { redis } = fakeRedis();
    assert.equal(resolveSalt(undefined, "production"), undefined);
    assert.equal(resolveSalt("", "production"), undefined);
    assert.ok(resolveSalt(undefined, "development"));
    assert.equal(resolveSalt("abc", "production"), "abc");
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: undefined });
    const e = await l.check("1.2.3.4");
    assert.ok(e.type === "error" && e.code === "interno");
  });

  test("log entry has hashed ip, not raw ip", async () => {
    const { redis, store, ttl } = fakeRedis();
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const r = await l.check("203.0.113.7");
    assert.ok(passed(r));
    await l.record("203.0.113.7", entry(), r);
    const key = [...store.keys()].find((k) => k.startsWith("assistente:log:"))!;
    assert.ok(key);
    assert.equal(ttl.get(key), 7776000);
    const raw = store.get(key)!;
    assert.ok(!raw.includes("203.0.113.7"));
    const parsed = JSON.parse(raw);
    assert.match(parsed.ipHash, /^[0-9a-f]{64}$/);
    assert.equal(parsed.question, "q");
    assert.equal(parsed.ok, true);
  });

  test("records cost on aborted run", async () => {
    const { redis, store } = fakeRedis();
    const l = createLimits(redis, config, at("2026-12-04T15:00:00Z"), { salt: "s" });
    const r = await l.check("1.2.3.4");
    assert.ok(passed(r));
    await l.record("1.2.3.4", entry({ ok: false, aborted: true }), r);
    assert.ok(near("assistente:usd:dia:2026-12-04", store, USAGE_COST));
    assert.ok(near("assistente:usd:mes:2026-12", store, USAGE_COST));
    const key = [...store.keys()].find((k) => k.startsWith("assistente:log:"))!;
    const parsed = JSON.parse(store.get(key)!);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.aborted, true);
  });
});
