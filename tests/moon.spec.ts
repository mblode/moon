import { expect, test } from "@playwright/test";

import { canvasBrightness } from "./helpers";

// A 95 percent lit moon, so a black canvas is unmistakably a failure.
const GIBBOUS = new Date("2026-12-25T20:25:00Z");

test("renders tonight's moon without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.clock.setFixedTime(GIBBOUS);
  await page.goto("/moon");

  await expect(page.getByText(/Waning Gibbous.*95% lit/u)).toBeVisible();
  await expect
    .poll(() => canvasBrightness(page), { timeout: 20_000 })
    .toBeGreaterThan(8);
  expect(errors).toEqual([]);
});
