// Error-path check: HTTP 400, error event, and history sent after a failure.
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:3100";
const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const bodies = [];
let mode = "400";
await page.route("**/api/assistente", (r) => {
  bodies.push(JSON.parse(r.request().postData()));
  if (mode === "400") return r.fulfill({ status: 400, contentType: "application/json", body: '{"error":"history inválido"}' });
  if (mode === "limite") return r.fulfill({ status: 200, contentType: "application/x-ndjson", body: '{"type":"error","code":"limite_dia","message":"Limite diário atingido."}\n{"type":"done"}\n' });
  return r.fulfill({ status: 200, contentType: "application/x-ndjson", body: '{"type":"text","delta":"ok"}\n{"type":"done"}\n' });
});
await page.goto(base + "/modulos/assistente", { waitUntil: "networkidle" });
const box = page.getByLabel("Pergunta", { exact: true });
const ask = async (t) => { await box.fill(t); await box.press("Enter"); await page.waitForTimeout(800); };
await ask("um"); console.log("400:", await page.locator("p[role=alert]").innerText());
mode = "limite"; await ask("dois"); console.log("limite:", await page.locator("p[role=alert]").last().innerText());
mode = "ok"; await ask("tres");
console.log("history sent (should be just 'tres'):", JSON.stringify(bodies.at(-1).history));
await ask("quatro");
console.log("then:", JSON.stringify(bodies.at(-1).history.map((t) => t.role)));
await box.fill("x".repeat(4001)); console.log("over limit send disabled:", await page.getByLabel("Enviar pergunta").isDisabled());
await browser.close();
