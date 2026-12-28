/**
 * preprocessForOcr() on synthetic images made with sharp. Checks output
 * properties (grayscale, size, polarity) rather than running OCR, except for
 * one OCR smoke test at the end (downloads eng.traineddata once, gitignored).
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { preprocessForOcr } from "../src/preprocess.ts";

/** A flyer-like image: text in `fg` on a `bg` background. */
function flyer(width: number, height: number, fg: string, bg: string, text = "JAZZ NIGHT 7PM") {
  const size = Math.round(height / 8);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect width="100%" height="100%" fill="${bg}"/>
  <text x="50%" y="50%" font-family="Helvetica, Arial, sans-serif" font-size="${size}" font-weight="bold"
        fill="${fg}" text-anchor="middle" dominant-baseline="middle">${text}</text>
</svg>`;
  return sharp(Buffer.from(svg));
}

async function describeOutput(buf: Buffer) {
  const meta = await sharp(buf).metadata();
  const stats = await sharp(buf).stats();
  return { meta, stats, mean: stats.channels[0].mean };
}

/** Mean brightness of a small patch in the top-left corner (always background in our flyers). */
async function cornerMean(buf: Buffer) {
  const { channels } = await sharp(buf).extract({ left: 5, top: 5, width: 20, height: 20 }).stats();
  return channels[0].mean;
}

describe("preprocessForOcr", () => {
  test("outputs an opaque, effectively grayscale PNG", async () => {
    const input = await flyer(1600, 1000, "#c00", "#ffe").jpeg().toBuffer();
    const out = await preprocessForOcr(input);
    const { meta } = await describeOutput(out);
    assert.equal(meta.format, "png");
    // Note: the PNG is currently stored as RGB(A), and R/G/B can differ by a
    // level or two from rounding in the per-channel blend; Tesseract doesn't mind.
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    const c = info.channels;
    let maxSpread = 0;
    for (let i = 0; i < data.length; i += c) {
      if (c >= 3) {
        const spread = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
        if (spread > maxSpread) maxSpread = spread;
      }
      if ((c === 2 || c === 4) && data[i + c - 1] !== 255) assert.fail(`pixel ${i / c} is not opaque`);
    }
    assert.ok(maxSpread <= 4, `colour left in output: max R/G/B spread ${maxSpread}`);
  });

  test("dark text on light stays light background with dark text", async () => {
    const input = await flyer(1600, 1000, "#111", "#eee").png().toBuffer();
    const out = await preprocessForOcr(input);
    const { mean, stats } = await describeOutput(out);
    assert.ok(mean > 180, `expected mostly white, mean=${mean}`);
    assert.ok(stats.channels[0].min < 60, "text should still be dark");
    assert.ok((await cornerMean(out)) > 230, "background should be white");
  });

  test("light text on a dark flyer is inverted to dark-on-light", async () => {
    const input = await flyer(1600, 1000, "#fff", "#151530").png().toBuffer();
    const out = await preprocessForOcr(input);
    const { mean, stats } = await describeOutput(out);
    assert.ok(mean > 180, `expected inverted to mostly white, mean=${mean}`);
    assert.ok(stats.channels[0].min < 60, "text should be dark after inversion");
    assert.ok((await cornerMean(out)) > 230, "background should be white");
  });

  test("large photos are shrunk to a 2000px long side, keeping aspect ratio", async () => {
    const input = await flyer(4000, 3000, "#000", "#fff").jpeg().toBuffer();
    const { meta } = await describeOutput(await preprocessForOcr(input));
    assert.equal(meta.width, 2000);
    assert.equal(meta.height, 1500);
  });

  test("portrait photos use height as the long side", async () => {
    const input = await flyer(1500, 3000, "#000", "#fff").jpeg().toBuffer();
    const { meta } = await describeOutput(await preprocessForOcr(input));
    assert.equal(meta.width, 1000);
    assert.equal(meta.height, 2000);
  });

  test("tiny images are enlarged at most 2.5x", async () => {
    const input = await flyer(120, 60, "#000", "#fff", "HI").png().toBuffer();
    const { meta } = await describeOutput(await preprocessForOcr(input));
    assert.equal(meta.width, 300);
    assert.equal(meta.height, 150);
  });

  test("very small images (2x2) still process", async () => {
    const input = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).png().toBuffer();
    const { meta } = await describeOutput(await preprocessForOcr(input));
    assert.equal(meta.width, 5);
  });

  // Known bug: an image whose upscaled side is < 5px makes median(5) throw
  // "rank: window too large" (src/preprocess.ts, the median(5) step).
  test("a 1x1 or 1px-wide image does not crash", { todo: "median(5) fails on images under 5px after upscaling" }, async () => {
    for (const [width, height] of [[1, 1], [1, 100]]) {
      const input = await sharp({ create: { width, height, channels: 3, background: "#fff" } }).png().toBuffer();
      await preprocessForOcr(input);
    }
  });

  test("EXIF orientation is applied (sideways photo comes out upright)", async () => {
    // Stored landscape 1200x600, but EXIF 6 says "rotate 90deg CW to display"
    const input = await flyer(1200, 600, "#000", "#fff").jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const stored = await sharp(input).metadata();
    assert.equal(stored.orientation, 6);
    const { meta } = await describeOutput(await preprocessForOcr(input));
    assert.ok(meta.height! > meta.width!, `expected portrait, got ${meta.width}x${meta.height}`);
    assert.equal(meta.width, 1000); // 600x1200 upright, scaled 2000/1200 (under the 2.5x cap)
    assert.equal(meta.height, 2000);
  });

  test("a shadow gradient is flattened to an even background", async () => {
    // Background fades from light grey to darker grey (like a shadow across the page)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#eee"/><stop offset="1" stop-color="#888"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
      <text x="50%" y="50%" font-family="Arial" font-size="120" fill="#111" text-anchor="middle">SHADOW</text>
    </svg>`;
    const out = await preprocessForOcr(await sharp(Buffer.from(svg)).png().toBuffer());
    const meta = await sharp(out).metadata();
    const patch = (left: number) =>
      sharp(out).extract({ left, top: 20, width: 40, height: 40 }).stats().then((s) => s.channels[0].mean);
    const [l, r] = await Promise.all([patch(20), patch(meta.width! - 60)]);
    assert.ok(Math.abs(l - r) < 40, `left ${l} vs right ${r} should be close after flattening`);
  });

  test("rejects input that isn't an image", async () => {
    await assert.rejects(preprocessForOcr(Buffer.from("not an image")));
  });
});

describe("OCR smoke test", { timeout: 120_000 }, () => {
  let shutdown: (() => Promise<void>) | undefined;
  after(async () => shutdown?.());

  test("tesseract reads preprocessed light-on-dark text", async () => {
    const ocr = await import("../src/ocr.ts");
    shutdown = ocr.shutdownOcr;
    const input = await flyer(1600, 600, "#fff", "#202040", "JAZZ NIGHT").png().toBuffer();
    const { text, confidence } = await ocr.readText(await preprocessForOcr(input));
    assert.match(text.toUpperCase(), /JAZZ\s*NIGHT/, `OCR read: ${JSON.stringify(text)}`);
    assert.ok(confidence > 50, `confidence ${confidence}`);
  });
});
