"use client";

import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h2 className="mb-3 font-heading text-2xl font-bold text-foreground">Algo deu errado</h2>
      <p className="mb-6 max-w-md text-muted-foreground">
        Ocorreu um erro ao carregar esta página. Tente novamente ou volte para
        o Hub.
      </p>
      {error.message && (
        <p className="mb-4 rounded-lg border bg-card px-4 py-2 font-sans tabular-nums text-xs text-muted-foreground">
          {error.message}
        </p>
      )}
      <div className="flex gap-3">
        <Button onClick={reset} className="h-10 px-5 font-heading font-bold">
          Tentar novamente
        </Button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- full reload is intended to recover from the error */}
        <a
          href="/"
          className="inline-flex h-10 items-center rounded-lg border bg-card px-5 font-heading text-sm font-semibold text-foreground no-underline transition-colors hover:border-primary/40 hover:text-primary"
        >
          Voltar ao Hub
        </a>
      </div>
    </div>
  );
}
