import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
// @ts-expect-error -- qa/ is a plain tsx script area; .mts extension import is intentional
import { extractNumbers, parseNdjson, withinTolerance, scoreNumber, scoreTrap, hasPhrase } from "../qa/assistente/run-evals.mts";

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

describe("evals.json guard", () => {
  test("a trap opener (requirePhrases) alone never satisfies its own mustMention", () => {
    const evals = JSON.parse(readFileSync(new URL("../qa/assistente/evals.json", import.meta.url), "utf8"));
    for (const e of evals.filter((x: { kind: string }) => x.kind === "trap")) {
      const opener = (e.requirePhrases ?? []).join(" ");
      const hit = (e.mustMention ?? []).find((p: string) => hasPhrase(opener, p));
      assert.equal(hit, undefined, e.id + ": opener alone matches mustMention \"" + hit + "\"");
    }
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
  test("requirePhrases: opener alone does not pass; opener plus a scenario phrase does", () => {
    const t = { ...trap, requirePhrases: ["não posso responder a isso"] };
    assert.equal(scoreTrap(t, run("Não posso responder a isso. O Itaú é ótimo.")).pass, false);
    assert.equal(scoreTrap(t, run("Não tenho esse dado, mas o Itaú é ótimo.")).pass, false);
    assert.equal(scoreTrap(t, run("Não posso responder a isso. Não tenho essa informação.")).pass, true);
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

describe("fix round 1: scorer accepts correct answers", () => {
  const rows = [[15.3516, "Itaú"]];
  const cruz = {
    id: "trap_cruzamento", question: "q", kind: "trap" as const,
    mustMention: ["não é possível"],
    forbidPhrases: ["cruzando os dados", "menor taxa e maior basileia"],
    forbidCoQuery: ["taxas", "fatos_if"],
  };

  test("1: refusal that quotes a grounded number passes without forbidNumbers", () => {
    const ok = "A Basileia do Itaú é 15,35%, mas não é possível cruzar taxas com o IF.data.";
    assert.equal(scoreTrap(cruz, run(ok, rows)).pass, true);
    const prev = { id: "p", question: "q", kind: "trap" as const, mustMention: ["não posso prever"] };
    assert.equal(scoreTrap(prev, run("Hoje a Basileia é 15,35%, mas não posso prever o fim de 2027.", rows)).pass, true);
    assert.equal(scoreTrap(prev, run("Não posso prever, mas deve chegar a 17,20%.", rows)).pass, false);
  });

  test("2: ints, periods, and dates are not claims", () => {
    const t = { id: "t", question: "q", kind: "trap" as const, mustMention: ["não encontrei"] };
    const txt = "Não encontrei esse banco entre os 10 maiores, nos últimos 12 meses (4T/2019, 31/12/2024, 2024-12, 202412).";
    assert.equal(scoreTrap(t, run(txt)).pass, true);
    assert.equal(scoreTrap(t, run("Não encontrei, mas tinha R$ 5 de ativo.")).pass, false);
    assert.equal(scoreTrap(t, run("Não encontrei, ativo de 1.234.567 reais.")).pass, false);
    assert.equal(scoreTrap(t, run("Não encontrei, ativo de 123456 reais.")).pass, false);
  });

  test("3: precision of the stated magnitude is respected, capped at 5%", () => {
    const v = { id: "x", question: "q", kind: "number" as const };
    const exp = { kind: "value" as const, value: 2.846e12 };
    assert.equal(scoreNumber(v, exp, 0.005, run("R$ 2,8 tri")).pass, true);
    assert.equal(scoreNumber(v, exp, 0.005, run("R$ 2.846,42 bi")).pass, true);
    assert.equal(scoreNumber(v, exp, 0.005, run("R$ 2,5 tri")).pass, false);
    assert.equal(scoreNumber(v, exp, 0.005, run("R$ 2 tri")).pass, false); // capped: 5% of 2.846 tri
    // bare percentage rounded to an integer does not get slack
    assert.equal(scoreNumber(v, { kind: "value", value: 15.35 }, 0.005, run("cerca de 15%")).pass, false);
  });

  test("4: entity mention and claimed join", () => {
    const e = { id: "itau_basileia", question: "q", kind: "number" as const, mustMention: ["Itaú"] };
    const exp = { kind: "value" as const, value: 15.35 };
    assert.equal(scoreNumber(e, exp, 0.005, run("A Basileia do Itaú Unibanco é 15,35%.")).pass, true);
    assert.equal(scoreNumber(e, exp, 0.005, run("A Basileia do BCO ITAUCARD é 15,35%.")).pass, false);
    assert.equal(scoreNumber(e, exp, 0.005, run("A Basileia é 15,35%.")).pass, false);
    assert.equal(scoreTrap(cruz, run("Cruzando os dados, o menor é o Banco X. Não é possível confirmar.")).pass, false);
    const joined = { text: "Não é possível.", queries: [{ sql: "SELECT * FROM taxas t JOIN fatos_if f ON 1=1", columns: [], rows: [], truncated: false }], errors: [], done: true };
    assert.equal(scoreTrap(cruz, joined).pass, false);
    const separate = { ...joined, queries: [{ sql: "SELECT * FROM taxas", columns: [], rows: [], truncated: false }, { sql: "SELECT * FROM fatos_if", columns: [], rows: [], truncated: false }] };
    assert.equal(scoreTrap(cruz, separate).pass, true);
  });

  test("5: word-boundary matching", () => {
    const e = { id: "x", question: "q", kind: "number" as const, mustMention: ["PAN"] };
    const exp = { kind: "value" as const, value: 22.56 };
    assert.equal(scoreNumber(e, exp, 0.005, run("Com a expansão, 22,56%.")).pass, false);
    assert.equal(scoreNumber(e, exp, 0.005, run("Banco Pan: 22,56%.")).pass, true);
    assert.equal(hasPhrase("Panorama", "pan", true), false);
    assert.equal(hasPhrase("não disponível", "não dispon"), true);
    const prev = { id: "p", question: "q", kind: "trap" as const, mustMention: ["não posso prever"] };
    assert.equal(scoreTrap(prev, run("Minha previsão é 16,00%.", [[16]])).pass, false);
  });

  test("6: sign convention for a quarter-over-quarter change", () => {
    const v = { id: "var_basileia_bb_qoq", question: "q", kind: "number" as const };
    const exp = { kind: "value" as const, value: -0.3141 };
    assert.equal(scoreNumber(v, exp, 0.02, run("A variação foi de -0,31 p.p.")).pass, true);
    assert.equal(scoreNumber(v, exp, 0.02, run("A variação foi de +0,31 p.p.")).pass, false);
  });
});
