// Computed-style diff between two servers, element by element (same DOM order).
// Groups differences by property and before -> after value, so a theme change
// shows up as a short list of intended swaps (e.g. font-family) and nothing else.
// Usage: node style-diff.mjs <baseA> <baseB> [scopeA] [scopeB]
// Optional scopes are CSS selectors for root elements: only they and their
// descendants are compared (e.g. module content before/after a wrapper div).
// With scopes, "/" is skipped (the landing has no module content).
import { chromium } from "playwright";
const ROUTES = [
  "/", "/modulos/ativos-passivos", "/modulos/resultado", "/modulos/credito-pf",
  "/modulos/credito-pj", "/modulos/credito-regiao", "/modulos/cartograma",
  "/modulos/indices", "/modulos/taxas-juros", "/modulos/feedback", "/modulos/sobre",
];

const [, , A = "http://localhost:3200", B = "http://localhost:3100", SA, SB] = process.argv;
const PROPS = [
  "color", "background-color", "background-image", "border-top-color", "border-bottom-color",
  "border-left-color", "border-right-color", "border-top-left-radius", "box-shadow",
  "outline-color", "font-family", "font-weight", "font-feature-settings", "font-variant-numeric",
];

async function collect(page, url, scope) {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  return page.evaluate(([props, scope]) => {
    // Skip Plotly/SVG internals: their geometry depends on text metrics.
    const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "NEXT-ROUTE-ANNOUNCER", "TEMPLATE"]);
    const roots = scope ? [...document.querySelectorAll(scope)] : null;
    const all = roots ? roots.flatMap((r) => [r, ...r.querySelectorAll("*")]) : [...document.querySelectorAll("body *")];
    const els = all.filter((e) => !SKIP.has(e.tagName) && !e.closest("next-route-announcer") && !e.closest("svg") && !e.closest(".js-plotly-plot"));
    return els.map((e) => {
      const cs = getComputedStyle(e);
      return { tag: e.tagName, v: props.map((p) => cs.getPropertyValue(p)) };
    });
  }, [PROPS, scope]);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(120000);
const groups = new Map();
for (const r of SA ? ROUTES.filter((x) => x !== "/") : ROUTES) {
  const a = await collect(page, A + r, SA);
  const b = await collect(page, B + r, SB);
  if (a.length !== b.length) console.log(`${r}: element count ${a.length} -> ${b.length}`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i].tag !== b[i].tag) { console.log(`${r}: DOM diverges at #${i} ${a[i].tag}/${b[i].tag}`); break; }
    PROPS.forEach((p, k) => {
      if (a[i].v[k] === b[i].v[k]) return;
      const key = `${p}: ${a[i].v[k]}  ->  ${b[i].v[k]}`;
      const g = groups.get(key) || { n: 0, routes: new Set() };
      g.n++; g.routes.add(r); groups.set(key, g);
    });
  }
}
await browser.close();
const rows = [...groups].sort((x, y) => y[1].n - x[1].n);
for (const [k, g] of rows) console.log(`${String(g.n).padStart(5)}  ${k}   [${[...g.routes].length} routes]`);
console.log(`${rows.length} distinct property changes`);
