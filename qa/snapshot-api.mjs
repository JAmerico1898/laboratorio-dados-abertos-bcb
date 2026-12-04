// Snapshot every /api/* GET route with representative parameters.
// Usage: node snapshot-api.mjs <baseUrl> <outDir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [, , base = "http://localhost:3100", outDir = "out/api-before"] = process.argv;
const m = await import("../lib/constants.ts");

const SEGS = ["S1,S2", "S1,S2,S3,S4,N1,N2,N4"];
const urls = ["/api/health", "/api/quarter"];
for (const v of m.MODULO1_VARS) for (const s of SEGS) urls.push(`/api/ifdata/${m.RELATORIO_RESUMO}?variable=${v.key}&segments=${s}`);
for (const v of m.MODULO2_VARS) for (const s of SEGS) urls.push(`/api/ifdata/${m.RELATORIO_RESULTADO}?variable=${v.key}&segments=${s}&annualized=true`);
for (const v of m.MODULO3_VARS) for (const s of SEGS) urls.push(`/api/ifdata/${m.RELATORIO_CREDITO_PF}?variable=${v.key}&segments=${s}`);
for (const v of m.MODULO4_VARS) for (const s of SEGS) urls.push(`/api/ifdata/${m.RELATORIO_CREDITO_PJ}?variable=${v.key}&segments=${s}`);
for (const v of m.MODULO6_VARS) for (const s of SEGS) urls.push(`/api/ifdata/${m.RELATORIO_CREDITO_GEO}?variable=${v.key}&segments=${s}`);
for (const i of m.INDICES) for (const s of SEGS) urls.push(`/api/indices?index=${i.key}&segments=${s}`);
for (const seg of ["pf", "pj"]) {
  urls.push(`/api/taxas/rankings?segment=${seg}`, `/api/taxas/banks?segment=${seg}`);
  for (const mod of m.MODALITIES) urls.push(`/api/taxas/${mod.slug}?segment=${seg}`);
}
// Error paths must also be preserved.
urls.push("/api/ifdata/abc?variable=x", "/api/ifdata/1?variable=nao_existe", "/api/taxas/nao-existe", "/api/taxas/bank");

// A few banks per segment, taken from the live bank list.
for (const seg of ["pf", "pj"]) {
  const banks = await (await fetch(`${base}/api/taxas/banks?segment=${seg}`)).json();
  const list = Array.isArray(banks) ? banks : banks.banks ?? [];
  const names = list.map((b) => (typeof b === "string" ? b : b.name ?? b.NomeInstituicao)).filter(Boolean);
  const pick = [...names.slice(0, 3), ...names.filter((n) => /ITA[UÚ] UNIBANCO|CAIXA|NUBANK/i.test(n)).slice(0, 3)];
  for (const n of [...new Set(pick)]) urls.push(`/api/taxas/bank?name=${encodeURIComponent(n)}&segment=${seg}`);
}

mkdirSync(outDir, { recursive: true });
const index = [];
let n = 0;
for (const u of urls) {
  const res = await fetch(base + u);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { __nonJson: text.slice(0, 500) }; }
  const file = String(n++).padStart(3, "0") + ".json";
  const json = JSON.stringify({ url: u, status: res.status, body });
  writeFileSync(join(outDir, file), json);
  const sha = createHash("sha256").update(json).digest("hex").slice(0, 16);
  index.push(`${file} ${res.status} ${sha} ${u}`);
}
writeFileSync(join(outDir, "_index.txt"), index.join("\n") + "\n");
console.log(`${urls.length} URLs -> ${outDir}`);
console.log(`non-200: ${index.filter((l) => !/ 200 /.test(l)).length}`);
