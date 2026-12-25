import { expect, type Page } from "@playwright/test";

import { solveMoon, steadyLean } from "../lib/astro";
import { guessPlace } from "../lib/location";

/** From the moon's centre, in radii, so it holds wherever the layout puts it. */
interface Region {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** What the page should be showing at its own clock and in its own city. */
async function pageSky(page: Page) {
  const { now, zone } = await page.evaluate(() => ({
    now: Date.now(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const { lat, lon } = guessPlace(zone);
  const date = new Date(now);
  const lean = steadyLean({ date, lat, lon });
  const { distance, sunDir } = solveMoon({ date, lat, lean, lon });
  // The disk's share of the canvas's shorter side: 80% for the closest moon there
  // ever is, 201 moon radii away, and less for the rest.
  return { fill: (0.8 * 201) / distance, sun: sunDir };
}

/** The moon alone, without the text and controls drawn over it. */
export function moonPicture(page: Page): Promise<Buffer> {
  return page.locator("canvas").screenshot({
    style: "body * { visibility: hidden } canvas { visibility: visible }",
  });
}

/** Red channel of the canvas, in device pixels. Red stands in for brightness:
    the moon is close to grey. */
async function measure(page: Page, region?: Region) {
  // A screenshot includes whatever is drawn over the canvas, so hide the rest.
  const { fill } = await pageSky(page);
  const png = await moonPicture(page);
  return page.evaluate(
    async ({ area, share, src }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("no 2d context");
      }
      context.drawImage(image, 0, 0);
      const { height, width } = image;
      const radius = (Math.min(width, height) * share) / 2;
      const [x, y, w, h] = area
        ? [
            width / 2 + area.left * radius,
            height / 2 + area.top * radius,
            (area.right - area.left) * radius,
            (area.bottom - area.top) * radius,
          ].map(Math.round)
        : [0, 0, width, height];
      const { data } = context.getImageData(x, y, w, h);
      const levels: number[] = [];
      let left = w;
      let lit = 0;
      let right = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += data[i];
        if (data[i] > 40) {
          const column = (i / 4) % w;
          left = Math.min(left, column);
          lit += 1;
          right = Math.max(right, column);
        }
        levels.push(data[i]);
      }
      levels.sort((a, b) => a - b);
      const at = (part: number) => levels[Math.floor(levels.length * part)];
      return {
        bright: at(0.9),
        brightness: sum / levels.length,
        brightest: at(0.98),
        dark: at(0.1),
        lit,
        width: right - left + 1,
      };
    },
    {
      area: region,
      share: fill,
      src: `data:image/png;base64,${png.toString("base64")}`,
    }
  );
}

/** Mean brightness, 0 to 255. */
export async function canvasBrightness(page: Page): Promise<number> {
  const { brightness } = await measure(page);
  return brightness;
}

/** Sunlit pixels where the sun is well below the horizon: there should be none. */
export async function litNightPixels(page: Page): Promise<number> {
  const { fill, sun } = await pageSky(page);
  const png = await moonPicture(page);
  return page.evaluate(
    async ({ share, src, toSun }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("no 2d context");
      }
      context.drawImage(image, 0, 0);
      const { height, width } = image;
      const { data } = context.getImageData(0, 0, width, height);
      const radius = (Math.min(width, height) * share) / 2;
      // The gate in moon-scene.tsx ends 4.6 degrees past the terminator.
      const dark = Math.sin((-5 * Math.PI) / 180);
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) {
        const x = (((i / 4) % width) + 0.5 - width / 2) / radius;
        const y = (height / 2 - Math.floor(i / 4 / width) - 0.5) / radius;
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        const height0 = x * toSun[0] + y * toSun[1] + z * toSun[2];
        lit += height0 < dark && data[i] > 40 ? 1 : 0;
      }
      return lit;
    },
    {
      share: fill,
      src: `data:image/png;base64,${png.toString("base64")}`,
      toSun: sun,
    }
  );
}

/** The dark seas against the bright highlands, over the middle of the disk. */
export async function surfaceLevels(page: Page) {
  const { bright, brightest, dark } = await measure(page, {
    bottom: 0.65,
    left: -0.65,
    right: 0.65,
    top: -0.65,
  });
  return { bright, brightest, dark };
}

/** From the first sunlit column to the last, so only a full moon's diameter. */
export async function diskWidth(page: Page): Promise<number> {
  const { width } = await measure(page);
  return width;
}

/** Mean brightness once the maps are in and the fade has finished. */
export async function settledBrightness(page: Page): Promise<number> {
  await page.waitForLoadState("networkidle");
  let last = -1;
  await expect
    .poll(
      async () => {
        const previous = last;
        last = await canvasBrightness(page);
        return last > 1 && last === previous;
      },
      { intervals: [400], timeout: 20_000 }
    )
    .toBe(true);
  return last;
}

/** How alike two views of the moon are: 1 for identical, 0 for unrelated. Only
    ground sunlit in both counts, so a moving terminator does not. */
export function likeness(
  page: Page,
  before: Buffer,
  after: Buffer
): Promise<number> {
  return page.evaluate(
    async (sources) => {
      const [a, b] = await Promise.all(
        sources.map(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext("2d");
          if (!context) {
            throw new Error("no 2d context");
          }
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        })
      );
      const pairs: [number, number][] = [];
      for (let i = 0; i < a.length; i += 4) {
        if (a[i] > 40 && b[i] > 40) {
          pairs.push([a[i], b[i]]);
        }
      }
      const mean = (k: 0 | 1) =>
        pairs.reduce((sum, pair) => sum + pair[k], 0) / pairs.length;
      const [ma, mb] = [mean(0), mean(1)];
      let ab = 0;
      let aa = 0;
      let bb = 0;
      for (const [x, y] of pairs) {
        ab += (x - ma) * (y - mb);
        aa += (x - ma) ** 2;
        bb += (y - mb) ** 2;
      }
      return ab / Math.sqrt(aa * bb);
    },
    [before, after].map(
      (png) => `data:image/png;base64,${png.toString("base64")}`
    )
  );
}
