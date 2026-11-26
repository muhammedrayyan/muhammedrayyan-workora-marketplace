// Generates the app icon, Android adaptive icon layers, splash mark and the
// in-app wordmarks from the website's brand files (public/goworkora/assets/brand).
// Run from mobile/: `npm run assets:brand`. Output is committed; re-run only
// when the brand files change. Uses jimp-compact, which ships with Expo's
// image tooling (@expo/image-utils), so no extra dependency is needed.
// Expo prebuild/EAS derives every platform size from these 1024px masters.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Jimp = require("jimp-compact");

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = resolve(here, "..");
const brandDir = resolve(mobileRoot, "../public/goworkora/assets/brand");
const outDir = resolve(mobileRoot, "assets/images");
mkdirSync(outDir, { recursive: true });

const BACKGROUND = 0x0e0e10ff; // Nocturne --nx-bg
const LIGHT_INK = { r: 0xf2, g: 0xf2, b: 0xef }; // Nocturne --nx-text

/** Make the white backdrop transparent and optionally recolour the dark ink. */
function prepare(image, { recolorInk, monochrome = false }) {
  image.scan(0, 0, image.bitmap.width, image.bitmap.height, function scan(x, y, idx) {
    const d = this.bitmap.data;
    const r = d[idx];
    const g = d[idx + 1];
    const b = d[idx + 2];
    const a = d[idx + 3];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const saturation = Math.max(r, g, b) - Math.min(r, g, b);
    if (saturation < 40 && lum > 200) {
      // Near-white backdrop -> transparent, keeping anti-aliased edges soft.
      d[idx + 3] = Math.round(Math.min(a, Math.max(0, (255 - lum) * (255 / 55))));
    }
    if (monochrome) {
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
      return;
    }
    if (recolorInk && saturation < 40 && lum <= 200) {
      const mix = lum / 200; // 0 for solid ink, ~1 on soft edges
      d[idx] = Math.round(LIGHT_INK.r * (1 - mix) + r * mix);
      d[idx + 1] = Math.round(LIGHT_INK.g * (1 - mix) + g * mix);
      d[idx + 2] = Math.round(LIGHT_INK.b * (1 - mix) + b * mix);
    }
  });
  return image;
}

async function mark(options) {
  const image = await Jimp.read(resolve(brandDir, "goworkora-mark-transparent.png"));
  prepare(image, options);
  image.autocrop({ tolerance: 0.0002, cropOnlyFrames: false });
  return image;
}

function onCanvas(source, size, fraction, background) {
  const canvas = new Jimp(size, size, background);
  const glyph = source.clone();
  glyph.scaleToFit(Math.round(size * fraction), Math.round(size * fraction));
  canvas.composite(glyph, Math.round((size - glyph.bitmap.width) / 2), Math.round((size - glyph.bitmap.height) / 2));
  return canvas;
}

const lightMark = await mark({ recolorInk: true });
const monoMark = await mark({ recolorInk: false, monochrome: true });

await onCanvas(lightMark, 1024, 0.62, BACKGROUND).writeAsync(resolve(outDir, "icon.png"));
await onCanvas(lightMark, 1024, 0.5, 0x00000000).writeAsync(resolve(outDir, "android-icon-foreground.png"));
await new Jimp(1024, 1024, BACKGROUND).writeAsync(resolve(outDir, "android-icon-background.png"));
await onCanvas(monoMark, 1024, 0.5, 0x00000000).writeAsync(resolve(outDir, "android-icon-monochrome.png"));
await onCanvas(lightMark, 1024, 0.8, 0x00000000).writeAsync(resolve(outDir, "splash-icon.png"));

for (const [name, recolorInk] of [
  ["wordmark-on-dark.png", true],
  ["wordmark-on-light.png", false],
]) {
  const wordmark = await Jimp.read(resolve(brandDir, "goworkora-wordmark-transparent.png"));
  prepare(wordmark, { recolorInk });
  wordmark.autocrop({ tolerance: 0.0002, cropOnlyFrames: false });
  wordmark.resize(720, Jimp.AUTO);
  await wordmark.writeAsync(resolve(outDir, name));
}
console.log(`Brand assets written to ${outDir}`);
