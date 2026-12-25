import { expect, type Page, test } from "@playwright/test";

import { canvasBrightness, litPixels, settledBrightness } from "./helpers";

// A 95 percent lit moon, so a black canvas is unmistakably a failure.
const GIBBOUS = new Date("2026-12-25T20:25:00Z");
const READOUT = /Waning Gibbous.*95% lit/u;

async function open(page: Page) {
  await page.clock.setFixedTime(GIBBOUS);
  await page.goto("/moon");
  await expect(page.getByText(READOUT)).toBeVisible();
}

const moonIsLit = (page: Page) =>
  expect
    .poll(() => canvasBrightness(page), { timeout: 20_000 })
    .toBeGreaterThan(8);

const place = (page: Page) => page.getByRole("combobox");

async function choose(page: Page, name: string) {
  await place(page).click();
  await page.getByRole("option", { name }).click();
}

test("renders tonight's moon without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page);
  await moonIsLit(page);
  expect(errors).toEqual([]);
});

test.describe("in Los Angeles", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("shows that city's sky, not Melbourne's", async ({ page }) => {
    await open(page);
    await expect(place(page)).toHaveText("Los Angeles");
    // Melbourne has it 5 degrees up at this moment.
    await expect(page.getByText("below the horizon")).toBeVisible();
  });
});

test.describe("with location allowed", () => {
  test.use({
    geolocation: { latitude: 51.5, longitude: -0.12 },
    permissions: ["geolocation"],
  });

  test("uses your location", async ({ page }) => {
    await open(page);
    await choose(page, "Use my location");
    await expect(place(page)).toHaveText("Your location");
    await expect(page.getByText("Couldn't get your location")).toBeHidden();
  });
});

test("keeps the page when a texture fails", async ({ page }) => {
  await page.route("**/textures/**", (route) => route.abort());
  await open(page);
  await moonIsLit(page);
});

test("draws again after the browser drops the WebGL context", async ({
  page,
}) => {
  await open(page);
  const before = await settledBrightness(page);
  await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const extension = canvas
      ?.getContext("webgl2")
      ?.getExtension("WEBGL_lose_context");
    if (!(canvas && extension)) {
      throw new Error("no context to lose");
    }
    canvas.addEventListener("webglcontextlost", () =>
      setTimeout(() => extension.restoreContext(), 100)
    );
    extension.loseContext();
  });
  await expect
    .poll(async () => Math.abs((await canvasBrightness(page)) / before - 1), {
      timeout: 15_000,
    })
    .toBeLessThan(0.05);
});

test("says so when WebGL is missing", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await open(page);
  await expect(page.getByText("The 3D view needs WebGL")).toBeVisible();
});

test.describe("browsing New York from Auckland", () => {
  test.use({ timezoneId: "Pacific/Auckland" });

  test("ruler and readout name the same day", async ({ page }) => {
    await open(page);
    await choose(page, "New York");
    await page.getByRole("slider").press("ArrowRight");
    await expect(page.getByText(/^Sat,? 26 Dec/u)).toBeVisible();
    await expect(page.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      "Saturday 26 December 2026"
    );
  });
});

test("names the year once it is a different one", async ({ page }) => {
  await open(page);
  await expect(page.getByText(/25 Dec,/u)).toBeVisible();
  await page.getByRole("slider").press("PageUp");
  await expect(page.getByText(/1 Jan 2027/u)).toBeVisible();
});

test("links its own icons", async ({ page, request }) => {
  await page.goto("/moon");
  const hrefs = await page
    .locator("link[rel~='icon'], link[rel='apple-touch-icon']")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) {
    expect(href).toMatch(/^\/moon\//u);
  }
  const responses = await Promise.all(
    hrefs.map((href) => request.get(href ?? ""))
  );
  expect(responses.every((response) => response.ok())).toBe(true);
});

test.describe("at a fixed size", () => {
  test.use({ deviceScaleFactor: 2, viewport: { height: 800, width: 1280 } });

  test("keeps the night side dark", async ({ page }) => {
    // Facets past the terminator lit up near the limb of this 30% crescent: 435
    // pixels of them with the old maps, 25 with these if the gate is removed.
    await page.clock.setFixedTime(new Date("2027-01-01T20:26:00Z"));
    await page.goto("/moon");
    await expect(page.getByText(/Waning Crescent.*30% lit/u)).toBeVisible();
    await settledBrightness(page);
    const nearDarkLimb = { height: 260, width: 260, x: 1500, y: 920 };
    expect(await litPixels(page, nearDarkLimb)).toBe(0);
  });
});

test("downloads each surface map once", async ({ page }) => {
  const maps: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/textures/")) {
      maps.push(new URL(request.url()).pathname);
    }
  });
  await open(page);
  await moonIsLit(page);
  await page.waitForLoadState("networkidle");
  expect(maps.toSorted()).toEqual([
    "/moon/textures/moon-color-v2.webp",
    "/moon/textures/moon-normal-v2.webp",
  ]);
});
