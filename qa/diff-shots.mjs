// Pixel diff between two screenshot folders.
// Usage: node diff-shots.mjs <beforeDir> <afterDir> <diffDir>
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

const [, , a = "out/shots-before", b = "out/shots-after", d = "out/shots-diff"] = process.argv;
mkdirSync(d, { recursive: true });
const rows = [];
for (const f of readdirSync(a).filter((x) => x.endsWith(".png")).sort()) {
  const A = PNG.sync.read(readFileSync(`${a}/${f}`));
  let B;
  try { B = PNG.sync.read(readFileSync(`${b}/${f}`)); } catch { rows.push([f, "MISSING", ""]); continue; }
  if (A.width !== B.width || A.height !== B.height) {
    rows.push([f, "SIZE", `${A.width}x${A.height} -> ${B.width}x${B.height}`]);
    continue;
  }
  const out = new PNG({ width: A.width, height: A.height });
  const px = pixelmatch(A.data, B.data, out.data, A.width, A.height, { threshold: 0.1 });
  if (px) writeFileSync(`${d}/${f}`, PNG.sync.write(out));
  rows.push([f, px, ((px / (A.width * A.height)) * 100).toFixed(4) + "%"]);
}
for (const r of rows) console.log(r.join("\t"));
