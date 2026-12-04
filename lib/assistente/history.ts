// Persisted chat history (text turns only). Domain-agnostic core.
import type { ChatTurn } from "./types";

export const HISTORY_KEY = "assistente:historico:v1";

function isValid(v: unknown): v is ChatTurn[] {
  if (!Array.isArray(v)) return false;
  return v.every((t, i) => {
    const turn = t as { role?: unknown; text?: unknown } | null;
    // The server requires alternation starting with the user.
    const expected = i % 2 === 0 ? "user" : "assistant";
    return turn?.role === expected && typeof turn.text === "string" && turn.text.trim() !== "";
  });
}

/** Returns the stored turns, or [] if missing, unparsable or malformed. */
export function loadHistory(storage: Storage): ChatTurn[] {
  try {
    const raw = storage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!isValid(parsed)) return [];
    // A trailing user turn never got an answer: drop it so the next send stays valid.
    return parsed.length % 2 === 1 ? parsed.slice(0, -1) : parsed;
  } catch {
    return [];
  }
}

export function saveHistory(storage: Storage, turns: ChatTurn[]): void {
  try {
    storage.setItem(HISTORY_KEY, JSON.stringify(turns));
  } catch {
    // Storage full or blocked: the chat still works in memory.
  }
}
