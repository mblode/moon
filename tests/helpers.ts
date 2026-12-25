import { expect, type Page } from "@playwright/test";

import { solveMoon } from "../lib/astro";
import { guessPlace } from "../lib/location";

/** From the moon's centre, in radii, so it holds wherever the layout puts it. */
interface Region {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** The disk's share of the canvas's shorter side: 80% for the closest moon there
    ever is, 201 moon radii away, and less for the rest. */
async function diskFill(page: Page): Promise<number> {
  const { now, zone } = await page.evaluate(() => ({
    now: Date.now(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const { lat, lon } = guessPlace(zone);
  const { distance } = solveMoon({ date: new Date(now), lat, lon });
  return (0.8 * 201) / distance;
}

/** Red channel of the canvas, in device pixels. Red stands in for brightness:
    the moon is close to grey. */
async function measure(page: Page, region?: Region) {
  // A screenshot includes whatever is drawn over the canvas, so hide the rest.
  const png = await page.locator("canvas").screenshot({
    style: "body * { visibility: hidden } canvas { visibility: visible }",
  });
  return page.evaluate(
    async ({ area, fill, src }) => {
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
      const radius = (Math.min(width, height) * fill) / 2;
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
      const at = (share: number) => levels[Math.floor(levels.length * share)];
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
      fill: await diskFill(page),
      src: `data:image/png;base64,${png.toString("base64")}`,
    }
  );
}

/** Mean brightness, 0 to 255. */
export async function canvasBrightness(page: Page): Promise<number> {
  const { brightness } = await measure(page);
  return brightness;
}

/** Pixels in a region bright enough to be sunlit rather than earthlit. */
export async function litPixels(page: Page, region: Region): Promise<number> {
  const { lit } = await measure(page, region);
  return lit;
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
