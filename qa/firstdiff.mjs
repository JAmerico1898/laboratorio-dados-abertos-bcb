// First row where two screenshots differ: node firstdiff.mjs <file>
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
const f = process.argv[2];
const [A, B] = ["out/shots-before", "out/shots-after"].map((d) => PNG.sync.read(readFileSync(`${d}/${f}`)));
const w = Math.min(A.width, B.width), h = Math.min(A.height, B.height);
for (let y = 70; y < h; y++) { // skip logo rows
  for (let x = 0; x < w; x++) {
    const a = (y * A.width + x) * 4, b = (y * B.width + x) * 4;
    if (Math.abs(A.data[a] - B.data[b]) + Math.abs(A.data[a + 1] - B.data[b + 1]) + Math.abs(A.data[a + 2] - B.data[b + 2]) > 30) {
      console.log(f, "first diff at y=", y, "x=", x); process.exit(0);
    }
  }
}
console.log(f, "no diff below y=70");
