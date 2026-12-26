import { expect, type Page, test } from "@playwright/test";

import { solveMoon } from "../lib/astro";
import { guessPlace } from "../lib/location";
import {
  canvasBrightness,
  diskWidth,
  likeness,
  litNightPixels,
  moonPicture,
  settledBrightness,
  surfaceLevels,
} from "./helpers";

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

/** Drawing in software stalls the page for longer than a real flick lasts, so
    tests of the scrolling itself do without the picture. */
const withoutWebGL = (page: Page) =>
  page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });

const time = (page: Page) => page.getByRole("slider");

const place = (page: Page) => page.getByRole("button", { name: "View from" });

/** Clear of the panel, where the moon is. */
const tapAway = (page: Page) => page.mouse.click(8, 8);

async function choose(page: Page, name: string) {
  await place(page).click();
  await page.getByRole("combobox").fill(name);
  await page.getByRole("option", { name }).first().click();
  await tapAway(page);
}

/** The map panel, once it has stopped sliding in. */
async function panelAtRest(page: Page) {
  const panel = page.getByRole("dialog");
  await panel.evaluate((element) =>
    Promise.all(element.getAnimations().map(({ finished }) => finished))
  );
  return panel;
}

/** Where a place is on the pin map, on screen. */
async function onMap(page: Page, lat: number, lon: number) {
  await panelAtRest(page);
  const box = await page.getByTestId("map").boundingBox();
  if (!box) {
    throw new Error("the map is not on screen");
  }
  return {
    x: box.x + ((lon + 180) / 360) * box.width,
    y: box.y + ((84 - lat) / 144) * box.height,
  };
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
    // The same moon leans another way from Melbourne.
    await moonIsLit(page);
    const here = await moonPicture(page);
    await choose(page, "Melbourne");
    await expect
      .poll(async () => likeness(page, here, await moonPicture(page)))
      .toBeLessThan(0.5);
  });
});

test("dropping a pin moves you there", async ({ page }) => {
  await open(page);
  await moonIsLit(page);
  const before = await moonPicture(page);
  await place(page).click();
  const panel = page.getByRole("dialog");
  await expect(panel.locator("svg path").first()).toBeAttached();

  const paris = await onMap(page, 48.87, 2.33);
  await page.mouse.click(paris.x, paris.y);
  await expect(panel).toContainText("Paris France");

  // Dragging it changes the moon on the way, not only at the end.
  const capeTown = await onMap(page, -33.92, 18.43);
  await page.mouse.move(paris.x, paris.y);
  await page.mouse.down();
  await page.mouse.move(capeTown.x, capeTown.y, { steps: 4 });
  await expect(panel).toContainText("Cape Town South Africa");
  await expect
    .poll(async () => likeness(page, before, await moonPicture(page)))
    .toBeLessThan(0.5);
  await page.mouse.up();

  await tapAway(page);
  await expect(panel).toBeHidden();
  await expect(place(page)).toHaveText("Cape Town");
});

test("fetches the cities only once the map opens", async ({ page }) => {
  let cities = 0;
  page.on("response", async (response) => {
    if (response.url().endsWith(".js")) {
      // A small place with no timezone of its own, so in no other file.
      const code = await response.text();
      cities += code.includes("Akureyri") ? 1 : 0;
    }
  });
  await open(page);
  await moonIsLit(page);
  await page.waitForLoadState("networkidle");
  expect(cities).toBe(0);
  await place(page).click();
  await expect.poll(() => cities).toBe(1);
});

test("finds a city by keyboard alone", async ({ page }) => {
  await open(page);
  await place(page).focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: "Search for a city" });
  await expect(search).toBeFocused();
  // Without its accent, and past the first match.
  await search.pressSequentially("reykjavik");
  await expect(page.getByRole("option")).toHaveCount(1);
  await search.fill("melbourne");
  await expect(page.getByRole("option").nth(1)).toContainText("United States");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "Melbourne United States"
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(place(page)).toBeFocused();
});

test("no match offers the pin instead", async ({ page }) => {
  await open(page);
  await place(page).click();
  const search = page.getByRole("combobox");
  await search.fill("zzzz");
  await expect(page.getByText("No city by that name")).toBeVisible();
  await page.getByRole("button", { name: "Drop a pin instead" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByTestId("map")).toBeVisible();
});

test("a map that fails to load says so, and tries again", async ({ page }) => {
  await open(page);
  await page.waitForLoadState("networkidle");
  await page.route("**/*.js", (route) => route.abort());
  await place(page).click();
  // Typing must not hide the bad news.
  await page.getByRole("combobox").fill("paris");
  await expect(page.getByRole("alert")).toHaveText("Couldn’t load the map.");
  await page.unroute("**/*.js");
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("option", { name: "Paris" }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Paris France");
});

test("a slow map says it is loading, even while you type", async ({ page }) => {
  await open(page);
  await page.waitForLoadState("networkidle");
  const { promise: arrived, resolve: arrive } = Promise.withResolvers<null>();
  await page.route("**/*.js", async (route) => {
    await arrived;
    await route.continue();
  });
  await place(page).click();
  await page.getByRole("combobox").fill("paris");
  await expect(page.getByText("Loading the map…")).toBeVisible();
  arrive(null);
  await expect(
    page.getByRole("option", { name: "Paris" }).first()
  ).toBeVisible();
  await expect(page.getByText("Loading the map…")).toBeHidden();
});

test("shows that it is finding you, and stops if you pick", async ({
  page,
}) => {
  // Nobody has answered the browser's question yet.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => {};
  });
  await open(page);
  await place(page).click();
  const locate = page.getByRole("button", { name: "Use my location" });
  await expect(locate).toHaveAttribute("aria-busy", "false");
  await locate.click();
  await expect(locate).toHaveAttribute("aria-busy", "true");
  await page.getByRole("combobox").fill("paris");
  await page.getByRole("option", { name: "Paris" }).first().click();
  await expect(locate).toHaveAttribute("aria-busy", "false");
});

test("the panel has a close button you can see and tab to", async ({
  page,
}) => {
  await open(page);
  await place(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const close = page.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  const size = await close.boundingBox();
  expect(size?.width).toBeGreaterThanOrEqual(44);
  expect(size?.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(place(page)).toBeFocused();
});

test.describe("with location allowed", () => {
  test.use({
    geolocation: { latitude: 51.5, longitude: -0.12 },
    permissions: ["geolocation"],
  });

  test("uses your location", async ({ page }) => {
    await open(page);
    await place(page).click();
    await page.getByRole("button", { name: "Use my location" }).click();
    await tapAway(page);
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
  await withoutWebGL(page);
  await open(page);
  await expect(page.getByText("The 3D view needs WebGL")).toBeVisible();
});

test.describe("browsing New York from Auckland", () => {
  test.use({ timezoneId: "Pacific/Auckland" });

  test("ruler and readout name the same day", async ({ page }) => {
    await open(page);
    await choose(page, "New York");
    await time(page).press("ArrowRight");
    await expect(page.getByText(/^Sat,? 26 Dec/u)).toBeVisible();
    await expect(time(page)).toHaveAttribute(
      "aria-valuetext",
      /^Saturday 26 December 2026/u
    );
  });
});

test("names the year once it is a different one", async ({ page }) => {
  await open(page);
  await expect(page.getByText(/25 Dec,/u)).toBeVisible();
  await time(page).press("PageUp");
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
    // Facets past the terminator lit up near the limb of this 30% crescent:
    // thousands of pixels of them if the gate in moon-scene.tsx is removed.
    await page.clock.setFixedTime(new Date("2027-01-01T20:26:00Z"));
    await page.goto("/moon");
    await expect(page.getByText(/Waning Crescent.*30% lit/u)).toBeVisible();
    await settledBrightness(page);
    expect(await litNightPixels(page)).toBe(0);
  });
});

test("a full moon has dark seas and bright highlands", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-08-28T04:18:00Z"));
  await page.goto("/moon");
  await settledBrightness(page);
  const { bright, brightest, dark } = await surfaceLevels(page);
  // Flat grey was 55 apart. Bright ground must still hold detail, so not white.
  expect(bright - dark).toBeGreaterThan(90);
  expect(brightest).toBeLessThan(250);
});

test.describe("from Brisbane", () => {
  test.use({ timezoneId: "Australia/Brisbane" });

  test("the moon does not flip between two days", async ({ page }) => {
    // Reported from an iPhone: at this clock time the moon passes under
    // Brisbane's feet between 16 and 17 February, and it turned upside down.
    await page.clock.setFixedTime(new Date("2026-12-25T22:07:00Z"));
    await page.goto("/moon");
    await expect(page.getByText(/Waning Gibbous.*95% lit/u)).toBeVisible();
    const slider = page.getByRole("slider");
    await slider.fill("52");
    await expect(page.getByText(/16 Feb/u).first()).toBeVisible();
    await settledBrightness(page);
    const before = await moonPicture(page);
    await slider.fill("53");
    await expect(page.getByText(/Waxing Gibbous.*78% lit/u)).toBeVisible();
    await settledBrightness(page);
    expect(
      await likeness(page, before, await moonPicture(page))
    ).toBeGreaterThan(0.5);
  });
});

test("names a supermoon, and draws it bigger", async ({ page }) => {
  // The closest full moon of 2026, and an ordinary one.
  const width = async (date: string, title: RegExp) => {
    await page.clock.setFixedTime(new Date(date));
    await page.goto("/moon");
    await expect(page.getByText(title)).toBeVisible();
    await settledBrightness(page);
    return diskWidth(page);
  };
  const near = await width("2026-12-24T01:28:00Z", /^Supermoon.*100% lit/u);
  const far = await width("2026-05-31T08:45:00Z", /^Full Moon.*100% lit/u);
  // Tests run in London, where the near one is also high overhead.
  const { lat, lon } = guessPlace("Europe/London");
  const distance = (date: string) =>
    solveMoon({ date: new Date(date), lat, lon }).distance;
  const expected =
    distance("2026-05-31T08:45:00Z") / distance("2026-12-24T01:28:00Z");
  expect(expected).toBeGreaterThan(1.15);
  expect(Math.abs(near / far / expected - 1)).toBeLessThan(0.01);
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

test("a long sideways scroll lands where it was sent", async ({
  isMobile,
  page,
}) => {
  await open(page);
  if (isMobile) {
    // Playwright has no wheel on mobile WebKit.
    await page
      .getByTestId("scrubber")
      .evaluate((scroller) => scroller.scrollBy(3000, 0));
  } else {
    await page.mouse.move(300, 200);
    await page.mouse.wheel(3000, 0);
  }
  // 3000px at 56px a day.
  await expect(time(page)).toHaveValue(/^5[345]$/u);
  await page.waitForTimeout(500);
  await expect(time(page)).toHaveValue(/^5[345]$/u);
});

test("keys step through time and stop at the ends", async ({ page }) => {
  await open(page);
  for (let i = 0; i < 20; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another
    await time(page).press("PageDown");
  }
  await expect(time(page)).toHaveValue("-140");
  await time(page).fill("-730");
  await time(page).press("PageDown");
  await expect(time(page)).toHaveValue("-730");
  await page.waitForTimeout(300);
  await expect(time(page)).toHaveValue("-730");
  await time(page).press("Home");
  await expect(time(page)).toHaveValue("0");
});

test("back to now appears once you have moved, and returns", async ({
  page,
}) => {
  await open(page);
  const back = page.getByRole("button", { name: "Back to now" });
  await expect(back).toBeHidden();
  await time(page).press("PageUp");
  await back.click();
  await expect(time(page)).toHaveValue("0");
  await expect(back).toBeHidden();
  await expect(page.getByText(READOUT)).toBeVisible();
});

test("back to now stops at now, whatever momentum is left", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "Playwright has no wheel on mobile WebKit");
  await withoutWebGL(page);
  await open(page);
  await time(page).fill("140");
  await page.mouse.move(300, 200);
  await page
    .getByRole("button", { name: "Back to now" })
    .evaluate((back: HTMLElement) => back.click());
  // The tail of a trackpad flick, still arriving while it travels back.
  for (let i = 0; i < 5; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await page.mouse.wheel(-120, 0);
  }
  await expect(time(page)).toHaveValue("0");
  await page.waitForTimeout(500);
  await expect(time(page)).toHaveValue("0");
  await expect(page.getByText(READOUT)).toBeVisible();
});

test("stops between days, at any moment", async ({ page }) => {
  await open(page);
  await page
    .getByTestId("scrubber")
    .evaluate((scroller) => scroller.scrollBy(84, 0));
  // A day and a half from 25 Dec, 8:25 pm.
  const landed = page.getByText(/27 Dec, 8:25\sam$/u);
  await expect(landed).toBeVisible();
  await page.waitForTimeout(500);
  await expect(landed).toBeVisible();
});

test("a mouse can drag the moon, and flick it", async ({ isMobile, page }) => {
  test.skip(isMobile, "phones scroll it natively");
  await withoutWebGL(page);
  await open(page);
  const position = () =>
    page.getByTestId("scrubber").evaluate((el) => el.scrollLeft);
  const start = await position();
  await page.mouse.move(500, 200);
  await page.mouse.down();
  await page.mouse.move(400, 202, { steps: 5 });
  await page.mouse.move(332, 204, { steps: 5 });
  // Held still before letting go, so it stays where it was put.
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect((await position()) - start).toBe(168);
  // Let go while moving, and it carries on, slowing to a stop.
  await page.mouse.move(500, 200);
  await page.mouse.down();
  await page.mouse.move(400, 202, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await position()) - start)
    .toBeGreaterThan(300);
  await page.mouse.down();
  const caught = await position();
  await page.waitForTimeout(300);
  expect(await position()).toBe(caught);
  await page.mouse.up();
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test.skip(({ browserName }) => browserName !== "chromium", "needs CDP");

  test("a held finger holds the moon still", async ({ page }) => {
    await open(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchEnd" | "touchMove" | "touchStart", x?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        touchPoints: x === undefined ? [] : [{ x, y: 200 }],
        type,
      });
    const position = () =>
      page.getByTestId("scrubber").evaluate((el) => el.scrollLeft);
    await touch("touchStart", 300);
    for (let x = 290; x >= 200; x -= 10) {
      // oxlint-disable-next-line no-await-in-loop -- a finger moves in order
      await touch("touchMove", x);
    }
    await page.waitForTimeout(200);
    const held = await position();
    await page.waitForTimeout(600);
    expect(await position()).toBe(held);
    await touch("touchEnd");
    // Let go between two days, and it stays there.
    await page.waitForTimeout(400);
    expect(await position()).toBe(held);
  });
});

for (const [width, height] of [
  [320, 568],
  [375, 553],
  [390, 664],
  [667, 375],
  [844, 390],
  [1280, 800],
  [1366, 650],
  [1920, 1080],
]) {
  test.describe(`at ${width}x${height}`, () => {
    test.use({ viewport: { height, width } });

    test("everything fits and nothing overlaps", async ({ page }) => {
      await open(page);
      await time(page).press("PageUp");
      // A canvas is 300 by 150 until the scene sizes it to its box.
      await expect
        .poll(async () => {
          const size = await page.locator("canvas").boundingBox();
          return size?.height;
        })
        .toBeGreaterThan(150);
      const box = async (name: string) => {
        const found = await page.locator(name).first().boundingBox();
        if (!found) {
          throw new Error(`${name} is not on screen`);
        }
        return found;
      };
      const [moon, ruler, picker, phase] = await Promise.all([
        box("canvas"),
        box(".ruler"),
        box("button[aria-label^=View]"),
        box("section p"),
      ]);
      for (const part of [moon, ruler, picker, phase]) {
        expect(part.x).toBeGreaterThanOrEqual(0);
        expect(part.y).toBeGreaterThanOrEqual(0);
        expect(part.x + part.width).toBeLessThanOrEqual(width);
        expect(part.y + part.height).toBeLessThanOrEqual(height);
      }
      const beside = moon.x + moon.width <= Math.min(ruler.x, picker.x);
      const above = moon.y + moon.height <= phase.y;
      expect(beside || above).toBe(true);
      // One line of text, even for the longest phase name.
      expect(phase.height).toBeLessThan(40);
      expect(picker.height).toBeGreaterThanOrEqual(44);
      const middle = (part: typeof picker) => part.x + part.width / 2;
      expect(Math.abs(middle(picker) - middle(phase))).toBeLessThan(1);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBe(0);

      // The panel leaves the moon in view, so you can watch it turn.
      await place(page).click();
      const dialog = await panelAtRest(page);
      const panel = await dialog.boundingBox();
      if (!panel) {
        throw new Error("the panel is not on screen");
      }
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width);
      expect(panel.y + panel.height).toBeLessThanOrEqual(height);
      // The disk fills 80 percent of the shorter side of its box.
      const radius = Math.min(moon.width, moon.height) * 0.4;
      const under = panel.y - (moon.y + moon.height / 2 + radius);
      const aside = panel.x - (moon.x + moon.width / 2 + radius);
      expect(Math.max(under, aside)).toBeGreaterThanOrEqual(0);
    });
  });
}
