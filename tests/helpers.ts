import { expect, type Page } from "@playwright/test";

/** From the moon's centre, in radii, so it holds wherever the layout puts it. */
interface Region {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** The disk's share of the canvas's shorter side: DISK_FILL in moon-scene.tsx. */
const DISK_FILL = 0.8;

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
      let lit = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += data[i];
        lit += data[i] > 40 ? 1 : 0;
      }
      return { brightness: sum / (data.length / 4), lit };
    },
    {
      area: region,
      fill: DISK_FILL,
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
