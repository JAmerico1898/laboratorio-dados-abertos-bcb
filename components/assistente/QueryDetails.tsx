import type { QueryResult } from "@/lib/assistente/types";

export default function QueryDetails({ result }: { result: QueryResult }) {
  const n = result.rows.length;
  return (
    <details className="group rounded-lg border bg-muted/40 text-sm">
      <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2 text-muted-foreground hover:text-primary">
        <span className="font-medium">Ver consulta</span>
        <span className="text-xs">
          {n} {n === 1 ? "linha" : "linhas"}
          {result.truncated ? ", resultado truncado" : ""}
        </span>
      </summary>
      <pre className="overflow-x-auto border-t px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
        {result.sql}
      </pre>
    </details>
  );
}
