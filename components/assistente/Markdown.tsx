import type { ReactNode } from "react";
import { parseBlocks } from "./markdown-parse";

// Minimal markdown renderer for untrusted model output. It builds React
// elements only (text is escaped by React, no HTML is ever parsed), and links
// and images are not supported, so there is no URL/XSS surface.
// Supported: paragraphs, #/##/### headings, -/* and 1. lists, GFM tables,
// **bold**, *italic*, `code`.

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={i++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`"))
      out.push(
        <code key={i++} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {t.slice(1, -1)}
        </code>
      );
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ text }: { text: string }) {
  const blocks = parseBlocks(text).map((b, k): ReactNode => {
    if (b.kind === "table") {
      return (
        <div key={k} className="my-3 max-w-full overflow-x-auto rounded-lg border">
          <table className="w-full min-w-max border-collapse text-sm">
            <thead className="bg-muted/60">
              <tr>
                {b.head.map((h, c) => (
                  <th key={c} className="border-b px-3 py-2 font-semibold" style={{ textAlign: b.aligns[c] ?? "left" }}>
                    {inline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri} className="border-b last:border-b-0">
                  {b.head.map((_, c) => (
                    <td key={c} className="px-3 py-1.5 tabular-nums" style={{ textAlign: b.aligns[c] ?? "left" }}>
                      {inline(r[c] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (b.kind === "heading") {
      return (
        <p key={k} className={`mt-4 mb-1 font-heading font-bold ${b.level === 1 ? "text-lg" : "text-base"}`}>
          {inline(b.text)}
        </p>
      );
    }
    if (b.kind === "list") {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag key={k} className={`my-2 space-y-1 pl-5 ${b.ordered ? "list-decimal" : "list-disc"}`}>
          {b.items.map((it, n) => (
            <li key={n}>{inline(it)}</li>
          ))}
        </Tag>
      );
    }
    return (
      <p key={k} className="my-2 leading-relaxed">
        {inline(b.text)}
      </p>
    );
  });
  return <div className="min-w-0 break-words">{blocks}</div>;
}
