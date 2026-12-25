import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);

// Tests run against the production build, so run `npm run build` first. WebKit
// here is Playwright's Linux build: close to Safari, but not iOS Safari.
export default defineConfig({
  forbidOnly: isCI,
  fullyParallel: true,
  outputDir: "test-results",
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          // Software WebGL, so the moon renders on machines without a GPU.
          args: [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
          ],
        },
      },
    },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "iphone", use: { ...devices["iPhone 15"] } },
  ],
  reporter: isCI ? [["github"], ["list"]] : "list",
  testDir: "tests",
  use: {
    baseURL: "http://localhost:3000",
    locale: "en-AU",
    screenshot: "only-on-failure",
    timezoneId: "Europe/London",
  },
  webServer: {
    command: "npm run start",
    reuseExistingServer: !isCI,
    url: "http://localhost:3000/moon",
  },
});
