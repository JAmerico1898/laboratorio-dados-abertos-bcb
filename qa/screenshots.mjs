// Full-page screenshots of the 11 routes at 1440px and 390px.
// Usage: node screenshots.mjs <baseUrl> <outDir>
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [, , base = "http://localhost:3100", outDir = "out/shots-before"] = process.argv;
export const ROUTES = [
  "/", "/modulos/ativos-passivos", "/modulos/resultado", "/modulos/credito-pf",
  "/modulos/credito-pj", "/modulos/credito-regiao", "/modulos/cartograma",
  "/modulos/indices", "/modulos/taxas-juros", "/modulos/feedback", "/modulos/sobre",
];
const WIDTHS = [1440, 390];

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
for (const w of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  for (const r of ROUTES) {
    await page.goto(base + r, { waitUntil: "networkidle" });
    // Let Plotly / SWR settle, then freeze animations and the caret.
    await page.waitForTimeout(2500);
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
    await page.waitForTimeout(300);
    const name = (r === "/" ? "home" : r.replace("/modulos/", "")) + `-${w}.png`;
    await page.screenshot({ path: `${outDir}/${name}`, fullPage: true });
    console.log(name);
  }
  await ctx.close();
}
await browser.close();
