import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { loadHistory, saveHistory } from "@/lib/assistente/history";
import type { ChatTurn } from "@/lib/assistente/types";

const KEY = "assistente:historico:v1";

function fakeStorage(initial?: string): Storage {
  const m = new Map<string, string>();
  if (initial !== undefined) m.set(KEY, initial);
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  } as Storage;
}

describe("history", () => {
  test("loadHistory discards invalid json", () => {
    assert.deepEqual(loadHistory(fakeStorage("{not json")), []);
  });

  test("loadHistory discards wrong shape", () => {
    assert.deepEqual(loadHistory(fakeStorage(JSON.stringify({ a: 1 }))), []);
    assert.deepEqual(loadHistory(fakeStorage(JSON.stringify([{ role: "system", text: "x" }]))), []);
    assert.deepEqual(loadHistory(fakeStorage(JSON.stringify([{ role: "user", text: 5 }]))), []);
  });

  test("round-trips turns", () => {
    const s = fakeStorage();
    const turns: ChatTurn[] = [
      { role: "user", text: "Qual o maior banco?" },
      { role: "assistant", text: "O **maior** é X." },
    ];
    saveHistory(s, turns);
    assert.deepEqual(loadHistory(s), turns);
  });
});
