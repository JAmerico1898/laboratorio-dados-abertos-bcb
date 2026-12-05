import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseBlocks, tokenizeInline } from "@/components/assistente/markdown-parse";

describe("parseBlocks always advances", () => {
  for (const [name, input] of [
    ["U+2028 in heading", "# a\u2028b"],
    ["U+2029 in heading", "# a\u2029b"],
    ["lone CR in heading", "# a\rb"],
    ["hash mid-line", "a # b"],
    ["heading then paragraph", "# t\ntext\n## u"],
    ["pipe without separator", "a | b\nc | d"],
    ["empty", ""],
  ] as const) {
    test(name, { timeout: 2000 }, () => {
      const blocks = parseBlocks(input);
      assert.ok(Array.isArray(blocks));
    });
  }

  test("normal heading, table and list", { timeout: 2000 }, () => {
    const blocks = parseBlocks("# Título\n\n| A | B |\n|---|--:|\n| 1 | 2 |\n\n- x\n- y");
    assert.deepEqual(blocks.map((b) => b.kind), ["heading", "table", "list"]);
    const t = blocks[1];
    assert.ok(t.kind === "table" && t.rows[0][1] === "2" && t.aligns[1] === "right");
  });

  test("separator splits heading lines", () => {
    assert.deepEqual(parseBlocks("# a\u2028b").map((b) => b.kind), ["heading", "para"]);
  });
});

describe("tokenizeInline", () => {
  const kinds = (s: string) => tokenizeInline(s).map((t) => `${t.kind}:${t.text}`);
  test("snake_case keys keep their underscores", () => {
    assert.deepEqual(kinds("credito_pct_ativos e _x_y_z"), ["text:credito_pct_ativos e _x_y_z"]);
    assert.deepEqual(kinds("use `credito_pct_ativos`"), ["text:use ", "code:credito_pct_ativos"]);
  });
  test("real italics and bold still work", () => {
    assert.deepEqual(kinds("um _termo_ e *outro* e **forte**"), [
      "text:um ",
      "em:termo",
      "text: e ",
      "em:outro",
      "text: e ",
      "strong:forte",
    ]);
  });
});
