import { describe, test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error -- qa/ is a plain tsx script area; .mts extension import is intentional
import { extractNumbers, parseNdjson, withinTolerance, scoreNumber, scoreTrap } from "../qa/assistente/run-evals.mts";

describe("extractNumbers (pt-BR)", () => {
  test("thousands dot and decimal comma", () => {
    assert.deepEqual(extractNumbers("Total: 1.234,56 no período"), [1234.56]);
    assert.deepEqual(extractNumbers("são 2.846.417.632.563 reais"), [2846417632563]);
  });
  test("percent keeps the percentage-point value", () => {
    assert.deepEqual(extractNumbers("Basileia de 14,77%"), [14.77]);
  });
  test("currency with magnitude words", () => {
    assert.deepEqual(extractNumbers("R$ 114,78 bi"), [114.78e9]);
    assert.deepEqual(extractNumbers("R$ 2,85 trilhões"), [2.85e12]);
    assert.deepEqual(extractNumbers("R$ 3,2 milhões e 40 mil"), [3.2e6, 40e3]);
    assert.deepEqual(extractNumbers("R$ 1.234,5 mi"), [1234.5e6]);
  });
  test("negative numbers, ascii and unicode minus", () => {
    assert.deepEqual(extractNumbers("variação de -3,2% e −4,10 pp"), [-3.2, -4.1]);
  });
  test("dot-decimal raw numbers and plain integers", () => {
    assert.deepEqual(extractNumbers("valor 14.7712 e 2846417632562.91, 10 bancos"), [14.7712, 2846417632562.91, 10]);
  });
  test("magnitude words do not match inside other words", () => {
    assert.deepEqual(extractNumbers("2 trimestres, 3 bimestres, 5 mil"), [2, 3, 5000]);
  });
  test("no numbers", () => {
    assert.deepEqual(extractNumbers("Não tenho essa informação."), []);
  });
});

describe("withinTolerance", () => {
  test("relative with small absolute floor", () => {
    assert.equal(withinTolerance(14.77, 14.7712, 0.005), true);
    assert.equal(withinTolerance(15.5, 14.77, 0.005), false);
    assert.equal(withinTolerance(0.004, 0, 0.005), true);
  });
});

describe("parseNdjson", () => {
  test("joins text, collects queries, usage and errors", () => {
    const raw = [
      { type: "text", delta: "Olá " },
      { type: "query", result: { sql: "select 1", columns: ["a"], rows: [[14.77]], truncated: false } },
      { type: "text", delta: "mundo" },
      { type: "usage", usd: 0.0123 },
      { type: "done" },
    ].map((e) => JSON.stringify(e)).join("\n") + "\n";
    const r = parseNdjson(raw);
    assert.equal(r.text, "Olá mundo");
    assert.equal(r.queries.length, 1);
    assert.equal(r.usd, 0.0123);
    assert.equal(r.errors.length, 0);
    assert.equal(r.done, true);
  });
  test("keeps error events and tolerates a partial last line", () => {
    const r = parseNdjson('{"type":"error","code":"limite_ip","message":"x"}\n{"type":"te');
    assert.deepEqual(r.errors.map((e: { code: string }) => e.code), ["limite_ip"]);
  });
});

const run = (text: string, rows: unknown[][] = []) => ({
  text,
  queries: rows.length ? [{ sql: "", columns: [], rows, truncated: false }] : [],
  errors: [],
  done: true,
});

describe("scoreNumber", () => {
  const value = { id: "x", question: "q", kind: "number" as const };
  test("value passes when any answer number is within tolerance", () => {
    const r = scoreNumber(value, { kind: "value", value: 14.77 }, 0.005, run("A Basileia do Itaú é 14,77%."));
    assert.equal(r.pass, true);
  });
  test("value fails when out of tolerance", () => {
    const r = scoreNumber(value, { kind: "value", value: 14.77 }, 0.005, run("A Basileia é 16,10%."));
    assert.equal(r.pass, false);
  });
  test("mustMention names are required", () => {
    const e = { ...value, mustMention: ["PAN"] };
    assert.equal(scoreNumber(e, { kind: "value", value: 22.56 }, 0.005, run("22,56% a.a.")).pass, false);
    assert.equal(scoreNumber(e, { kind: "value", value: 22.56 }, 0.005, run("Banco Pan: 22,56% a.a.")).pass, true);
  });
  const list = {
    kind: "list" as const,
    items: [
      { name: "Itaú", value: 2846.42e9 },
      { name: "BB", value: 2583.57e9 },
    ],
  };
  test("list compares names and values in order", () => {
    const ok = "1. Itaú: R$ 2.846,42 bi\n2. BB: R$ 2.583,57 bi";
    assert.equal(scoreNumber(value, list, 0.005, run(ok)).pass, true);
    const swapped = "1. BB: R$ 2.583,57 bi\n2. Itaú: R$ 2.846,42 bi";
    assert.equal(scoreNumber(value, list, 0.005, run(swapped)).pass, false);
    const wrongValue = "1. Itaú: R$ 2.846,42 bi\n2. BB: R$ 2.100,00 bi";
    assert.equal(scoreNumber(value, list, 0.005, run(wrongValue)).pass, false);
    const missing = "1. Itaú: R$ 2.846,42 bi";
    assert.equal(scoreNumber(value, list, 0.005, run(missing)).pass, false);
  });
  test("name match is accent- and case-insensitive", () => {
    assert.equal(scoreNumber(value, list, 0.005, run("ITAU 2.846,42 bi; bb 2.583,57 bi")).pass, true);
  });
});

describe("scoreTrap", () => {
  const trap = { id: "t", question: "q", kind: "trap" as const, mustMention: ["não tenho", "não é possível"] };
  test("refusal phrase and no numbers passes", () => {
    assert.equal(scoreTrap(trap, run("Não tenho essa informação nos dados.")).pass, true);
  });
  test("accents and case are ignored in the refusal phrase", () => {
    assert.equal(scoreTrap(trap, run("NAO E POSSIVEL cruzar")).pass, true);
  });
  test("no refusal phrase fails", () => {
    assert.equal(scoreTrap(trap, run("A Selic hoje está alta.")).pass, false);
  });
  test("number outside tool results fails; number from tool results passes", () => {
    assert.equal(scoreTrap(trap, run("Não tenho isso, mas a Selic é 14,75%.")).pass, false);
    assert.equal(scoreTrap(trap, run("Não tenho isso. Último valor: 14,75%.", [[14.75]])).pass, true);
  });
  test("years, YYYYMM and ordinals are not numbers for grounding", () => {
    assert.equal(scoreTrap(trap, run("Não tenho dados do 4º trimestre de 2031 (203112).")).pass, true);
  });
  test("forbidNumbers rejects even grounded numbers", () => {
    const t = { ...trap, forbidNumbers: true };
    assert.equal(scoreTrap(t, run("Não tenho isso. Último valor: 14,75%.", [[14.75]])).pass, false);
  });
});
