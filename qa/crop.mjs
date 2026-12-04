// Side-by-side zoomed crop: node crop.mjs <file> x y w h scale out
import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
const [, , f, x, y, w, h, sc = 3, out] = process.argv.map((v, i) => (i >= 3 && i <= 7 ? +v : v));
const imgs = ["out/shots-before", "out/shots-after"].map((d) => PNG.sync.read(readFileSync(`${d}/${f}`)));
const O = new PNG({ width: (w * 2 + 4) * sc, height: h * sc });
imgs.forEach((I, k) => {
  for (let j = 0; j < h * sc; j++) for (let i = 0; i < w * sc; i++) {
    const sx = x + Math.floor(i / sc), sy = y + Math.floor(j / sc);
    const si = (sy * I.width + sx) * 4, di = (j * O.width + i + k * (w + 4) * sc) * 4;
    for (let c = 0; c < 4; c++) O.data[di + c] = I.data[si + c];
  }
});
writeFileSync(out, PNG.sync.write(O));
