// The home-screen app's icons (rule 137), made from app/icon.svg: Android needs 192 and 512 PNGs, and a "maskable"
// one with the drawing inside the middle 80% (Android crops it to a circle or a squircle). Run once after the logo
// changes: node scripts/make-app-icons.mjs (sharp comes with Next).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = fs.readFileSync(path.join(root, "app", "icon.svg"));
const out = path.join(root, "public", "icons");
fs.mkdirSync(out, { recursive: true });
const BG = "#0b0d12";
for (const size of [192, 512]) {
  await sharp(svg, { density: 384 }).resize(size, size, { fit: "contain", background: BG }).flatten({ background: BG }).png().toFile(path.join(out, `icon-${size}.png`));
  const inner = Math.round(size * 0.62);
  const logo = await sharp(svg, { density: 384 }).resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } }).composite([{ input: logo, gravity: "center" }]).png().toFile(path.join(out, `maskable-${size}.png`));
}
console.log("made", fs.readdirSync(out).join(", "));
