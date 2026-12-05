// Pure block parser for the assistant's markdown subset (core, no imports).
// Invariant: every iteration of the main loop consumes at least one line, so
// no input (however malformed) can make it spin.

export type Align = "left" | "right" | "center";
export type Block =
  | { kind: "table"; head: string[]; aligns: Align[]; rows: string[][] }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "para"; text: string };

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const isTableRow = (line: string) => line.includes("|");

function alignOf(cell: string): Align {
  const l = cell.startsWith(":");
  const r = cell.endsWith(":");
  return l && r ? "center" : r ? "right" : "left";
}

// [\s\S] so the match never depends on how `.` treats exotic line separators.
const HEADING = /^(#{1,3})\s+([\s\S]*)$/;
const UL = /^\s*[-*]\s+/;
const OL = /^\s*\d+[.)]\s+/;

export function parseBlocks(text: string): Block[] {
  const lines = text.split(/\r\n|\r|\u2028|\u2029|\n/);
  const blocks: Block[] = [];
  const startsTable = (i: number) => i + 1 < lines.length && isTableRow(lines[i]) && isSep(lines[i + 1]);
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (startsTable(i)) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map(alignOf);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && isTableRow(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push({ kind: "table", head, aligns, rows });
    } else if (HEADING.test(line)) {
      const m = HEADING.exec(line)!;
      blocks.push({ kind: "heading", level: m[1].length, text: m[2] });
      i++;
    } else if (UL.test(line) || OL.test(line)) {
      const ordered = OL.test(line);
      const re = ordered ? OL : UL;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, ""));
      blocks.push({ kind: "list", ordered, items });
    } else {
      // Paragraph: the first line is always taken, later lines until another block starts.
      const para = [lines[i++]];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !HEADING.test(lines[i]) &&
        !UL.test(lines[i]) &&
        !OL.test(lines[i]) &&
        !startsTable(i)
      ) {
        para.push(lines[i++]);
      }
      blocks.push({ kind: "para", text: para.join(" ") });
    }
    // Structural guarantee against future rule mismatches.
    if (i === start) i++;
  }
  return blocks;
}

export type InlineToken = { kind: "text" | "strong" | "code" | "em"; text: string };

// `_italic_` only at word boundaries, so snake_case metric keys keep their underscores.
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|(?<!\w)_[^_\s][^_]*_(?!\w))/g;

/** Splits a line of text into plain/strong/code/em tokens (markers stripped). */
export function tokenizeInline(text: string): InlineToken[] {
  const out: InlineToken[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    const t = m[0];
    if (t.startsWith("**")) out.push({ kind: "strong", text: t.slice(2, -2) });
    else if (t.startsWith("`")) out.push({ kind: "code", text: t.slice(1, -1) });
    else out.push({ kind: "em", text: t.slice(1, -1) });
    last = m.index + t.length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}
