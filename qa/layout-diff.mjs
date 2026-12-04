// Compare element boxes between two servers to find the first layout divergence.
// Usage: node layout-diff.mjs <route> <width> [baseA] [baseB]
import { chromium } from "playwright";
const [, , route, width, A = "http://localhost:3200", B = "http://localhost:3100"] = process.argv;
const browser = await chromium.launch();
async function grab(base) {
  const ctx = await browser.newContext({ viewport: { width: +width, height: 900 }, reducedMotion: "reduce" });
  const p = await ctx.newPage(); p.setDefaultTimeout(120000);
  await p.goto(base + route, { waitUntil: "networkidle" }); await p.waitForTimeout(2500);
  const r = await p.evaluate(() => [...document.body.querySelectorAll("*")].map((e) => {
    const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return { tag: e.tagName.toLowerCase(), cls: (e.getAttribute("class") || "").slice(0, 120), y: Math.round(b.top + scrollY), h: Math.round(b.height), w: Math.round(b.width), lh: cs.lineHeight, fs: cs.fontSize, ff: cs.fontFamily.slice(0, 30), pad: cs.padding, txt: (e.textContent || "").trim().slice(0, 40) };
  }));
  await ctx.close(); return r;
}
const [a, b] = [await grab(A), await grab(B)];
console.log("elements", a.length, b.length);
let shown = 0, j = 0;
const key = (e) => e.tag + "|" + e.cls.replace(/\S*(gradient|linear|shrink|outline|aspect|leading)\S*/g, "") + "|" + e.txt;
for (const x of a) {
  // Align by tag+class+text, skipping elements only one side has.
  let k = j; while (k < b.length && key(b[k]) !== key(x)) k++;
  if (k === b.length) continue;
  const y = b[k]; j = k + 1;
  if (shown < 8 && (Math.abs(x.h - y.h) > 1 || x.lh !== y.lh || x.fs !== y.fs || x.pad !== y.pad)) {
    if (x.tag === "svg" || x.tag === "path" || x.tag === "g" || x.tag === "text") continue;
    console.log(JSON.stringify({ old: { ...x, ff: undefined }, new: { ...y, ff: undefined } })); shown++;
  }
}
await browser.close();
