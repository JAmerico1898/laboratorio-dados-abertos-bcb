"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import MessageView, { type UiMessage } from "./MessageView";
import { loadHistory, saveHistory } from "@/lib/assistente/history";
import type { ChatTurn, StreamEvent } from "@/lib/assistente/types";

const MAX_CHARS = 4000;
const WARN_CHARS = 3500;

const MSG_BAD_REQUEST =
  "Não foi possível enviar a pergunta. Confira se ela tem até 4.000 caracteres e tente de novo.";
const MSG_NETWORK = "Falha de conexão com o servidor. Verifique sua internet e tente de novo.";
const MSG_INTERRUPTED = "A resposta foi interrompida. Tente enviar a pergunta novamente.";

interface ChatProps {
  name: string;
  examples: string[];
  footerNotice: string;
}

export default function Chat({ name, examples, footerNotice }: ChatProps) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // Valid text-only history (alternating, ends with an assistant turn). It is
  // what gets persisted and sent; a failed exchange never enters it.
  const turns = useRef<ChatTurn[]>([]);
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const bottom = useRef<HTMLDivElement>(null);
  const hydrated = useRef(false);

  useEffect(() => {
    const saved = loadHistory(window.localStorage);
    turns.current = saved;
    if (saved.length) {
      setMessages(saved.map((t) => ({ id: nextId.current++, role: t.role, text: t.text })));
    }
    hydrated.current = true;
    return () => abort.current?.abort();
  }, []);

  // Follow the stream only while the reader is already near the bottom; never yank someone reading above.
  useEffect(() => {
    const el = bottom.current;
    if (!el) return;
    const gap = el.getBoundingClientRect().top - window.innerHeight;
    if (gap < 160) el.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || text.length > MAX_CHARS || busy) return;
      const history: ChatTurn[] = [...turns.current, { role: "user", text }];
      const userMsg: UiMessage = { id: nextId.current++, role: "user", text };
      const aId = nextId.current++;
      setMessages((m) => [...m, userMsg, { id: aId, role: "assistant", text: "", pending: true }]);
      setInput("");
      setBusy(true);
      // A new question always scrolls into view, whatever the reader was looking at.
      requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" }));

      const ctrl = new AbortController();
      abort.current = ctrl;
      const patch = (fn: (m: UiMessage) => UiMessage) =>
        setMessages((ms) => ms.map((m) => (m.id === aId ? fn(m) : m)));

      let answer = "";
      let sawDone = false;
      let error: string | undefined;
      const handle = (e: StreamEvent) => {
        if (e.type === "text") {
          answer += e.delta;
          patch((m) => ({ ...m, text: answer }));
        } else if (e.type === "query") {
          patch((m) => ({ ...m, queries: [...(m.queries ?? []), e.result] }));
        } else if (e.type === "chart") {
          patch((m) => ({ ...m, charts: [...(m.charts ?? []), e.spec] }));
        } else if (e.type === "error") {
          error = e.message;
        } else if (e.type === "done") {
          sawDone = true;
        }
      };

      try {
        const res = await fetch("/api/assistente", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ history }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          error = res.status === 400 ? MSG_BAD_REQUEST : MSG_NETWORK;
        } else {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line) continue;
              try {
                handle(JSON.parse(line) as StreamEvent);
              } catch {
                // Ignore a malformed line rather than lose the whole answer.
              }
            }
          }
          if (!sawDone && !error) error = MSG_INTERRUPTED;
        }
      } catch (err) {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return; // reset or unmount
        error = MSG_NETWORK;
      }
      if (ctrl.signal.aborted) return;

      patch((m) => ({ ...m, pending: false, error }));
      // Persist only when the assistant produced text, keeping alternation valid.
      if (answer.trim()) {
        turns.current = [...history, { role: "assistant", text: answer }];
        saveHistory(window.localStorage, turns.current);
      }
      setBusy(false);
    },
    [busy]
  );

  const reset = () => {
    abort.current?.abort();
    turns.current = [];
    saveHistory(window.localStorage, []);
    setMessages([]);
    setInput("");
    setBusy(false);
  };

  const len = input.length;
  const over = len > MAX_CHARS;
  const canSend = !busy && !over && input.trim().length > 0;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col">
      <div className="min-h-[50vh] space-y-6 pb-6" aria-live="polite">
        {messages.length === 0 ? (
          <section className="pt-4">
            <h2 className="font-heading text-xl font-bold text-foreground">
              Pergunte ao {name}
            </h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">
              Faça uma pergunta em português. A resposta vem dos dados abertos, com a consulta à mostra.
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {examples.map((ex) => (
                <li key={ex}>
                  <button
                    type="button"
                    onClick={() => send(ex)}
                    className="h-full w-full rounded-xl border bg-card px-4 py-3 text-left text-sm text-foreground transition-colors hover:border-primary/40 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          messages.map((m) => <MessageView key={m.id} message={m} />)
        )}
        <div ref={bottom} />
      </div>

      <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 pt-3 pb-3 backdrop-blur">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Textarea
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canSend) send(input);
                }
              }}
              rows={1}
              placeholder="Escreva sua pergunta"
              aria-label="Pergunta"
              aria-invalid={over}
              className="max-h-40 min-h-10 resize-none bg-card"
            />
          </div>
          <Button type="button" size="icon-lg" disabled={!canSend} onClick={() => send(input)} aria-label="Enviar pergunta">
            <ArrowUpIcon />
          </Button>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span className={over ? "font-medium text-destructive" : ""} role={over ? "alert" : undefined}>
            {over
              ? `Pergunta longa demais: ${len.toLocaleString("pt-BR")} de 4.000 caracteres`
              : len >= WARN_CHARS
                ? `${len.toLocaleString("pt-BR")} de 4.000 caracteres`
                : "Enter envia, Shift+Enter quebra a linha"}
          </span>
          {messages.length > 0 && (
            <Button type="button" variant="ghost" size="xs" onClick={reset}>
              <RotateCcwIcon />
              Nova conversa
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs leading-snug text-muted-foreground">{footerNotice}</p>
      </div>
    </div>
  );
}
