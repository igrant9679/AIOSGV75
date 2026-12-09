// node --experimental-strip-types scripts/test-qr.mjs [path to a folder with jsqr installed]
// lib/qr.ts (rule 119). Structure checks always; a real decode when a jsQR install is given (not a project dependency:
// `npm install jsqr` in a scratch folder and pass its path), at every version the encoder makes.
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { qrMatrix, qrPath } from "../lib/qr.ts";

const sample = (n) => "https://web-front.example.app/_front/login#setup=ABCD2345&next=/inbox".padEnd(n, "x").slice(0, n);

// sizes: version 1 is 21 modules, each version adds 4
assert.equal(qrMatrix("hi").length, 21);
assert.equal(qrMatrix(sample(90)).length % 4, 1);
assert.throws(() => qrMatrix("x".repeat(500)), /Too long/);
// finder patterns in three corners, and the dark module
for (const text of ["hi", sample(90), sample(300)]) {
  const m = qrMatrix(text);
  const s = m.length;
  for (const [cx, cy] of [[3, 3], [s - 4, 3], [3, s - 4]]) {
    assert.equal(m[cy][cx], true, "finder centre dark");
    assert.equal(m[cy][cx + 2], false, "finder ring light");
    assert.equal(m[cy][cx + 3], true, "finder edge dark");
  }
  assert.equal(m[s - 8][8], true, "the dark module");
}
const p = qrPath("hi");
assert.equal(p.size, 29);
assert.match(p.d, /^M4 4h1v1h-1z/);
console.log("ok - structure");

const dir = process.argv[2];
if (dir) {
  const jsQR = createRequire(path.join(dir, "x.js"))("jsqr");
  const decode = (text, scale = 4) => {
    const m = qrMatrix(text);
    const w = (m.length + 8) * scale;
    const px = new Uint8ClampedArray(w * w * 4).fill(255);
    m.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (!dark) return;
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++) {
            const o = (((y + 4) * scale + dy) * w + (x + 4) * scale + dx) * 4;
            px[o] = px[o + 1] = px[o + 2] = 0;
          }
      }),
    );
    return jsQR(px, w, w)?.data;
  };
  // a length at each version boundary region (1..15), plus the real shape of the link
  for (const n of [1, 10, 14, 20, 26, 40, 60, 80, 100, 120, 150, 180, 200, 230, 260, 300, 340, 380, 410]) assert.equal(decode(sample(n)), sample(n), `decodes at ${n} bytes`);
  assert.equal(decode("https://web-front-production-0000.up.railway.app/_front/login#setup=K7QM-3XPA&next=%2Finbox"), "https://web-front-production-0000.up.railway.app/_front/login#setup=K7QM-3XPA&next=%2Finbox");
  assert.equal(decode("Café ✓"), "Café ✓", "UTF-8 bytes");
  console.log("ok - a real reader decodes every version");
}
console.log("all passed");
