import type { Page } from "@playwright/test";

/** Mean red channel of the rendered canvas, 0 to 255. Red stands in for
    brightness: the moon is close to grey. */
export async function canvasBrightness(page: Page): Promise<number> {
  const png = await page.locator("canvas").screenshot();
  return page.evaluate(
    async (src) => {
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
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += data[i];
      }
      return sum / (data.length / 4);
    },
    `data:image/png;base64,${png.toString("base64")}`
  );
}
