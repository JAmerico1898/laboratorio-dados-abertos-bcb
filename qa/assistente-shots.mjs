// Screenshots of /modulos/assistente: empty state and after one (faked) answer.
// The stream is injected through Playwright route interception (deterministic, no API cost).
// Usage: node qa/assistente-shots.mjs <baseUrl> <outDir>
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [, , base = "http://localhost:3100", outDir = "qa/out/assistente-shots"] = process.argv;
mkdirSync(outDir, { recursive: true });

const events = [
  { type: "query", result: { sql: "SELECT nome, valor FROM fatos_if WHERE metrica = 'ativo_total' AND material AND trimestre = 202412 ORDER BY valor DESC LIMIT 10", columns: ["nome", "valor"], rows: Array.from({ length: 10 }, () => ["x", 1]), truncated: false } },
  { type: "chart", spec: { type: "bar", orientation: "h", title: "Ativo total, 4T24", unit: "R$ bi", x: ["ITAÚ UNIBANCO HOLDING S.A.", "BANCO DO BRASIL S.A.", "CAIXA ECONÔMICA FEDERAL", "BRADESCO", "SANTANDER (BRASIL) S.A.", "BTG PACTUAL", "BANCO SAFRA", "BANCO BMG"], y: [2400, 2100, 1900, 1750, 1000, 650, 300, 60] } },
  ...["Em **dezembro de 2024**, os maiores bancos por *ativo total* foram:\n\n", "| Banco | Ativo total (R$ bi) | Basileia (%) |\n|---|---:|---:|\n| Itaú | 2.400 | 14,8 |\n| Banco do Brasil | 2.100 | 13,1 |\n| Caixa | 1.900 | 15,2 |\n\n", "Filtro aplicado: material = sim, todos os segmentos, trimestre 4T24.\n\n- Itaú lidera por margem folgada\n- A Caixa fica em terceiro"].map((delta) => ({ type: "text", delta })),
  { type: "done" },
];

const browser = await chromium.launch();
for (const w of [1440, 390]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  await page.route("**/api/assistente", (r) =>
    r.fulfill({ status: 200, contentType: "application/x-ndjson", body: events.map((e) => JSON.stringify(e)).join("\n") + "\n" }),
  );
  await page.goto(base + "/modulos/assistente", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
  await page.screenshot({ path: `${outDir}/assistente-vazio-${w}.png`, fullPage: true });
  await page.getByRole("button", { name: /maiores bancos/ }).first().click();
  await page.getByText("Filtro aplicado").waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/assistente-resposta-${w}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(w, "horizontal overflow px:", overflow);
  await ctx.close();
}
await browser.close();
