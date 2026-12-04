"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const TYPES = ["💡 Sugestão", "❓ Dúvida", "🐛 Bug", "⭐ Elogio"];

export default function FeedbackForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [type, setType] = useState(TYPES[0]);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "success" | "error">("idle");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;

    setStatus("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, type, message }),
      });
      if (res.ok) {
        setStatus("success");
        setName("");
        setEmail("");
        setMessage("");
        setType(TYPES[0]);
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("error");
    }
  };

  return (
    <Card className="mx-auto max-w-2xl">
    <CardContent className="px-6 py-2">
    <form onSubmit={handleSubmit}>
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="fb-name"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Nome (opcional)
          </label>
          <Input
            id="fb-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Maria Silva"
            className="h-10 bg-card px-4"
          />
        </div>
        <div>
          <label
            htmlFor="fb-email"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            E-mail (opcional)
          </label>
          <Input
            id="fb-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Ex.: maria@email.com"
            className="h-10 bg-card px-4"
          />
        </div>
      </div>

      <div className="mb-4">
        <label
          htmlFor="fb-type"
          className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Tipo
        </label>
        <select
          id="fb-type"
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="h-10 w-full rounded-lg border border-input bg-card px-4 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div className="mb-4">
        <label
          htmlFor="fb-message"
          className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Mensagem
        </label>
        <Textarea
          id="fb-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={5}
          placeholder="Descreva sua sugestão, dúvida ou problema..."
          required
          className="resize-none bg-card px-4 py-2.5"
        />
      </div>

      <Button
        type="submit"
        disabled={status === "sending" || !message.trim()}
        className="h-11 w-full font-heading font-bold"
      >
        {status === "sending" ? "Enviando..." : "📤 Enviar"}
      </Button>

      {status === "success" && (
        <p className="mt-3 text-center text-sm font-semibold text-positive">
          ✅ Enviado com sucesso!
        </p>
      )}
      {status === "error" && (
        <p className="mt-3 text-center text-sm text-destructive">
          Erro ao enviar. Tente novamente.
        </p>
      )}
    </form>
    </CardContent>
    </Card>
  );
}
