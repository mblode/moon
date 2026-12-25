/**
 * Bakes public/textures from NASA's CGI Moon Kit.
 *
 * Run with `node scripts/build-textures.mjs <folder>`. The two source TIFFs,
 * about 90 MB together, are downloaded into that folder once and stay out of
 * git. https://svs.gsfc.nasa.gov/4720
 *
 * Bump VERSION whenever the output changes: /textures/* is cached as immutable
 * for a year, so a reused name leaves returning visitors on the old map.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

const VERSION = "v2";
const WIDTH = 4096;
const HEIGHT = 2048;

// Not svs.gsfc.nasa.gov/vis: those URLs answer 200 with a small JPEG preview.
const SOURCE =
  "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720";
/** LROC WAC, 643/566/415 nm as red, green and blue. December 2025 version. */
const COLOR = "lroc_color_16bit_srgb_4k.tif";
/** LOLA elevation in half-metres, offset so every value is positive. */
const ELEVATION = "ldem_16_uint.tif";
const METRES_PER_UNIT = 0.5;
const MOON_RADIUS_M = 1_737_400;

const OUT = path.join(import.meta.dirname, "../public/textures");

async function source(folder, name) {
  const file = path.join(folder, name);
  if (!existsSync(file)) {
    console.log(`downloading ${name}`);
    const response = await fetch(`${SOURCE}/${name}`);
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || type.includes("jpeg")) {
      throw new Error(`${name}: got ${response.status} ${type}`);
    }
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFile(file);
}

/**
 * Tangent-space normals: +X east, +Y north, +Z up, which is the frame three
 * derives from a sphere's UVs. Slopes are real, in metres over metres, so
 * normalScale stays at 1.
 */
async function bakeNormals(input) {
  const { data } = await sharp(input)
    .resize(WIDTH, HEIGHT, { fit: "fill", kernel: "cubic" })
    .toColourspace("grey16")
    .raw({ depth: "ushort" })
    .toBuffer({ resolveWithObject: true });
  const units = new Uint16Array(data.buffer, data.byteOffset, WIDTH * HEIGHT);
  const metres = (row, column) =>
    units[
      Math.min(HEIGHT - 1, Math.max(0, row)) * WIDTH +
        ((column + WIDTH) % WIDTH)
    ] * METRES_PER_UNIT;

  const northStep = (Math.PI * MOON_RADIUS_M) / HEIGHT;
  const out = Buffer.alloc(WIDTH * HEIGHT * 3);
  const slopes = new Float32Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row += 1) {
    const latitude = Math.PI / 2 - ((row + 0.5) * Math.PI) / HEIGHT;
    // The last rows shrink to nothing, where the slope would blow up.
    const eastStep =
      ((2 * Math.PI * MOON_RADIUS_M) / WIDTH) *
      Math.max(Math.cos(latitude), 0.02);
    for (let column = 0; column < WIDTH; column += 1) {
      const east =
        (metres(row, column + 1) - metres(row, column - 1)) / (2 * eastStep);
      const north =
        (metres(row - 1, column) - metres(row + 1, column)) / (2 * northStep);
      const length = Math.hypot(east, north, 1);
      const pixel = row * WIDTH + column;
      slopes[pixel] = Math.atan(Math.hypot(east, north)) * (180 / Math.PI);
      out[pixel * 3] = Math.round((-east / length + 1) * 127.5);
      out[pixel * 3 + 1] = Math.round((-north / length + 1) * 127.5);
      out[pixel * 3 + 2] = Math.round((1 / length + 1) * 127.5);
    }
  }
  slopes.sort();
  const at = (share) => slopes[Math.floor(slopes.length * share)].toFixed(1);
  console.log(`slope in degrees: median ${at(0.5)}, p90 ${at(0.9)}`);
  return sharp(out, { raw: { channels: 3, height: HEIGHT, width: WIDTH } });
}

const folder = process.argv.at(2);
if (!folder) {
  throw new Error("Usage: node scripts/build-textures.mjs <download folder>");
}
await mkdir(folder, { recursive: true });

const outputs = [
  [
    "color",
    sharp(await source(folder, COLOR)).toColourspace("srgb"),
    { effort: 6, quality: 82 },
  ],
  [
    "normal",
    await bakeNormals(await source(folder, ELEVATION)),
    { effort: 6, quality: 90 },
  ],
];
await Promise.all(
  outputs.map(async ([name, image, options]) => {
    const file = path.join(OUT, `moon-${name}-${VERSION}.webp`);
    const { size } = await image.webp(options).toFile(file);
    console.log(`${path.basename(file)} ${Math.round(size / 1024)} KB`);
  })
);
