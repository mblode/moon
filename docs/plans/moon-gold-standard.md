# Moon: gold standard plan

Written 2026-12-25 against `9dd401c`. This file is the authoritative copy.

## Outcome

The right moon for wherever the visitor is, rendered so it reads as a photograph, on the simplest screen that still answers "what does it look like and where is it", working as well on an iPhone as on a laptop.

Requested by the owner on 2026-12-25: fix the bugs, upgrade, "make the rendering perfect", "make the ui as simple as possible, no simpler", "perfect on mobile safari too". The specific choices below are proposals unless marked decided.

Done means live on `blode.co/moon` with every check in [Verification](#verification) passing, including the iPhone pass, which only a person with a phone can do.

## What is wrong today

"Reproduced" means observed in Chromium against a production build, or on the live site. "Read" means found in code only.

### P1: wrong or broken for real visitors

| # | Bug | Evidence | Cause |
|---|---|---|---|
| 1 | **Most visitors get Melbourne's moon under their own city's name.** Los Angeles showed "north-west, 5° up" when the moon was below its horizon. | Reproduced. 7 of 418 IANA zones resolve to their own coordinates. Bright-limb error at one instant: Paris 176°, Mumbai 121°, Los Angeles 117° | `lib/location.ts` `guessPlace()` matches on city *name* and falls back to `PLACES[0]` coordinates. Three listed cities miss too: Cape Town (zone is Johannesburg), São Paulo and Reykjavík (accents). `origin.exact` is set but never shown |
| 2 | **"Use my location" can never work.** | Reproduced with permission granted; the live response has the same header | `next.config.ts` sends `Permissions-Policy: geolocation=()` |
| 3 | **One failed texture replaces the whole page** with "This page couldn't load". | Reproduced by blocking `/textures/**` | `useTexture` throws and there is no error boundary |
| 4 | **After a lost WebGL context the moon stays black.** Mean canvas brightness: 28.9 before, 3 after restore. iOS can drop contexts for backgrounded tabs. | Reproduced with `WEBGL_lose_context` | `frameloop="demand"`, and nothing asks for a frame on restore |
| 5 | **Long scrubs snap back to within 20 days.** A 3000px wheel should reach day 54 and lands on 20. Fast PageDown reached -81 instead of -140 | Reproduced | Only labels within ±20 days are rendered, and those labels are the `scroll-snap-align` targets |
| 6 | **`moon.blode.co/moon` redirects to `/moon/moon`, a 404.** Every `moon.blode.co/moon/*` URL is affected | Reproduced live | The `/:path*` redirect in `vercel.json` runs before the correct rules in `next.config.ts` |

### P2: visibly not right

| # | Bug | Evidence |
|---|---|---|
| 7 | Bright specks scattered over the night side near the limb: 435 stray pixels in the sample region | Reproduced. Normal-map facets facing the sun past the terminator are lit, and `LUNAR_BRDF` amplifies them where `mu` is near 0 |
| 8 | Relief is about three times too steep. Median slope 11° (p90 31°) against 3.5° (p90 12°) computed from NASA elevation data | Measured from `moon_normal.webp` and `ldem_16_uint.tif` |
| 9 | The normal map is damaged by compression; decoded vector length ranges 0.35 to 1.39 instead of 1 | Measured |
| 10 | At 1280x800 the phase text overlaps the bottom of the moon | Screenshot |
| 11 | On a phone in landscape the moon is about 86px wide | Screenshot, 844x390 |
| 12 | Holding a finger still mid-scrub moves the sky 27px under it | Reproduced. The 140ms `SETTLE_MS` timer does not know a finger is down |
| 13 | A viewport height change resizes the canvas and shifts the readout by 81px, which is what Safari's collapsing toolbar would trigger | Reproduced by resizing 664 to 745. Cause: `min-h-dvh` |
| 14 | The ruler and the readout can disagree on the date. Auckland browser viewing New York: ruler "Sunday 27", readout "Sat, 26" | Reproduced. `time-scrubber.tsx` formats in the browser's zone |
| 15 | PageDown at the start of the range goes to -737, past the declared minimum of -730 | Reproduced |
| 16 | Dates up to two years away show no year | Read |
| 17 | The Agentation dev toolbar never renders in production, but visitors still download it: 87 KB gzip | Measured: 586,815 to 500,233 bytes of JS without it |
| 18 | The browser tab shows blode.co's icon, not the moon's | Reproduced live. `/icon0.svg` has no `/moon` prefix, and the two files differ |

### P3: tidy up

- 19: copy says "fifteen days" (`app/layout.tsx`) and "thirty day" (`app/page.tsx` JSON-LD, three places). The range is two years each way.
- 20: `app/manifest.json` has white theme and background colours on a black app.
- 21: `interest-cohort` in `Permissions-Policy` is unrecognised and logs a warning on every load.
- 22: scrubbing by day skips a principal phase name occasionally (6 of 198 events over four years), because the ±6° window is narrower than some daily steps.
- 23: tap targets under 44px: GitHub link 36, back to now 36, city picker 40 tall.
- 24: `radix-ui` is an unused dependency.
- 25: `AGENTS.md` still describes `src/lib/astro.ts` and an `<h1>` in `index.html`. The CSP comment in `next.config.ts` says `next/font/local`.

### Healthy: leave alone

`lib/astro.ts` passes every check in `npm run verify`, including the limb angle against independent Meeus formulas. Lint passes and there is no horizontal overflow at 390px. `TEXTURE_FIX` is also correct for the NASA maps below.

## Approach: four pull requests

Each one ships on its own. Update `AGENTS.md` and `README.md` in the PR that makes them wrong; PR 4 removes the distance the README describes.

### PR 1: safety net and upgrades

Fixes 24.

There is no CI, and `vercel.json` `ignoreCommand` skips preview builds, so nothing builds a pull request before it merges.

- Upgrade `next` to 16.5.3, `react`/`react-dom` 19.3.1, `three` and `@types/three` 0.188, `@react-three/fiber` 9.8.2, `drei` 10.7.9, and the other packages to latest, **except** `typescript`, `blode-icons-react` and `@types/node`, whose new versions were not tried. Remove `radix-ui`. Close Dependabot #7 as superseded.
- Tried in a scratch copy: `npm audit` goes from 25 vulnerabilities (4 critical) to 0; `verify` and `build` pass. The moon renders the same at full and quarter (max channel difference 5 of 255); at crescent 2,130 of 336,000 pixels differ by 9 to 13.
- Known breakage: `oxlint.config.ts` fails to parse because the `react-compiler` rule no longer exists (`react/react-compiler` fails too), so delete that line. Six files then need `npm run format`. That leaves three new React findings: `moon-scene.tsx:132`, `time-scrubber.tsx:184` and `moon-app.tsx:95`. All three are deliberate, so suppress each on its line with the reason; PR 4 deletes the scrubber one.
- Add `.github/workflows/ci.yml` on pull requests: `npm ci`, `verify`, `lint`, `build`, `check-types`, then Playwright on Chromium and WebKit. Build comes before `check-types` because Next generates `LayoutProps` and image types.
- Add `@playwright/test`, a `test:e2e` script and `playwright.config.ts` (web server `npm run start`, base URL `http://localhost:3000/moon`, Node 24 in CI). Browser behaviour is where nearly every bug above lives, and nothing in the repo can test it.
- PR 1 adds one test only, in `tests/moon.spec.ts`: the page loads, the canvas is not black and there are no page errors. Every other Playwright row in Verification arrives in the PR that fixes its bug, so CI is never red by design.
- Let previews build, by removing the `VERCEL_ENV = preview` clause. An iPhone check needs a URL. **Wait for the owner's answer** (see the end); the rest of PR 1 does not depend on it.

### PR 2: right moon, never a dead page

Fixes 1, 2, 3, 4, 6, 14, 16, 17, 18, 19, 20, 21, 22, 25.

- **Location.** Generate `lib/zones.ts` from the public-domain IANA `zone.tab` (`scripts/build-zones.mjs`): zone to city, latitude, longitude. It covers 399 of the 418 zones; map the other 19, such as `Asia/Calcutta` and `Europe/Kiev`, from IANA `backward`. `guessPlace(zone)` takes the zone as an argument and looks up by zone, never by name. If a `PLACES` entry has that `tz`, it wins, so Johannesburg's zone shows Cape Town, with Cape Town's sky. Otherwise use the modern IANA name (Kolkata, not Calcutta). An unknown zone such as `UTC` shows "Melbourne", so label and picture always agree. Drop `exact`.
  - `verify` runs under plain Node, which cannot resolve `@/`. Import with `./zones.ts` and set `allowImportingTsExtensions` in `tsconfig.json`.
- **Headers.** `geolocation=(self)`; delete `interest-cohort`.
- **Failure.** An error boundary around `TexturedMoon` falls back to the existing `PlainMoon`. A missing WebGL throws outside React, so no boundary can catch it (reproduced: a blank stage with a working readout). Test for a `webgl2` context before mounting `MoonScene`, and show "3D view needs WebGL" if there is none. On `webglcontextrestored`, call `invalidate()`.
- **Redirects.** Delete the `redirects` block from `vercel.json`. `next.config.ts` already has the correct set.
- **Dates.** Pass the place's time zone to the ruler. Show the year when it is not the current one.
- **Dev toolbar.** Load Agentation through a dynamic import that production builds drop.
- **Phase names.** Widen the window in `nameOf` from 6 to 7.5 degrees, and add a daily-step check to `verify-astro.mjs`.
- **Metadata.** Prefix the icon URLs with `/moon`, correct the copy, and set manifest colours to `#05060a`.

### PR 3: rendering

Fixes 7, 8, 9. Prototyped; top row is today, bottom row is the prototype:

![Current and prototype renders at full, quarter and crescent](moon-gold-standard-render.jpg)

1. **Bake the maps from NASA's CGI Moon Kit** with `scripts/bake-textures.mjs` (use `sharp`). Keep the source TIFFs out of git.
   - Base URL: `https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/`
   - Colour: `lroc_color_16bit_srgb_4k.tif` (December 2025 version, 59 MB). The prototype used the 2019 `lroc_color_poles_4k.tif`.
   - Height: `ldem_16_uint.tif`, 5760x2880, half-metres. The older `svs.gsfc.nasa.gov/vis/...` URLs return 200 but serve a small JPEG preview.
   - Normals at 4096x2048: `n = normalize(-dh/dEast, -dh/dNorth, 1)`, in metres on a 1,737,400 m radius, with the east step scaled by `cos(latitude)` and longitude wrapped. Resize the heights first, then differentiate.
   - Save both as lossy WebP: normals at quality 90, colour at 82. Lossless normals are 8,856 KB, and quality 95 costs 2,014 KB for almost the same accuracy. This improves bug 9 rather than ending it: vector length 0.55 to 1.17, median direction error 1.4°. Three.js normalises in the shader, and the prototype looks clean.
2. **Use 4096x2048.** An iPhone at 3x draws a disk about 940px wide, which needs roughly 2,950px around the equator. 2048 is too few and 8192 is wasted.
3. **Drop the roughness map** and set specular to zero. Lunar soil has no gloss, and it saves 408 KB.
4. **Gate light by the smooth sphere normal.** In `LUNAR_BRDF`, after the existing divide:
   ```glsl
   float geoMu0 = dot( normalize( vNormal ), directionalLights[ 0 ].direction );
   reflectedLight.directDiffuse *= smoothstep( -0.03, 0.03, geoMu0 );
   reflectedLight.directSpecular = vec3( 0.0 );
   reflectedLight.directDiffuse = 1.0 - exp( -2.2 * reflectedLight.directDiffuse );
   ```
   The gate took the stray pixels from 435 to 0. The last line lifts the grey disk without hard clipping. `0.03` and `2.2` are starting values; tune them against the three phases above.
5. **Raise the pixel ratio cap from 2 to 3.** Frames are drawn only on change.
6. **Give the new files new names**, `moon-color-v2.webp` and `moon-normal-v2.webp`. `/textures/*` is cached as immutable for a year, so reusing a name leaves returning visitors on the old map.
7. **Preload both maps** with `preload(url, { as: "image" })` from `react-dom` in `app/page.tsx`, with the `/moon` prefix written by hand, so they do not wait for the 235 KB Three.js chunk. Confirm in the network panel that each file downloads once; if twice, match the loader's `crossOrigin`.
8. **Correct the words:** `app/page.tsx` ("Colour, relief and roughness maps"), and the texture notes in `README.md` and `AGENTS.md`.

Budget: textures at or under 2.4 MB. The prototype measured 1,303 KB for normals and 1,073 KB for colour, against 1,822 KB today.

### PR 4: simpler screen, native feel in Safari

Fixes 5, 10, 11, 12, 13, 15, 23.

The whole screen:

```
              ( moon )

      Waning Gibbous · 95% lit
        Fri 25 Dec, 8:25 pm
   ──┴──┴──┴──┴──┃──┴──┴──┴──┴──
        [ London v ]  east, 21° up
```

- **Removed:** distance in km, the visible "View from" label (keep it as the accessible name) and the header. The GitHub link moves to the footer.
- **Kept:** phase, lit, date, ruler, city, where to look, and "back to now", which appears only when you have moved.
- **One change of words:** "below the horizon" becomes "rises 9:40 pm" in the same slot, from `SearchRiseSet` (0.6 ms per call) with `limitDays` 2. With 1, Los Angeles found no rise in 68 of 2,000 samples; with 2, none failed. Add the weekday if it rises on another day ("rises Sat 12:10 am"). Near the poles it can return `null`; keep "below the horizon" then.
- **One scroller instead of two.** Today the sky and ruler are separate scroll containers mirrored through refs, timers and flags; bugs 5, 12 and 15 all come from that. Replace them with one native horizontal scroller covering the moon and ruler, with 1,461 empty day elements as permanent snap points. The ruler is drawn from its scroll position. Safari then supplies momentum and settling, and the settle timers go. This is not prototyped; what was tested is that removing the ±20-day snap targets fixes the wheel jump.
  - The scroller is a transparent layer over the moon, text and ruler. "Back to now" and the city row sit above it. In landscape it still covers the full block.
  - Keep the existing mouse-drag handler, since a mouse cannot drag a scroller. Drop the mapping from vertical wheel to days: it stops the page scrolling when the pointer is over the ruler.
  - A visually hidden `<input type="range">` handles VoiceOver and clamps itself. Keep today's key handler on it: PageUp and PageDown move 7 days, Home returns to now.
- **One layout instead of two.** The first screen is a normal-flow `100svh` block: moon in the flexible row, readout beneath, prose after it. `svh` does not change when Safari's toolbar moves. This removes the `overlay` variant, both scrims and `full-bleed-bg`. Below 34rem of height in landscape, moon left and readout right.
- **Framing:** size the moon to 80% of the short side of its own area. Today `CAMERA_Z = 5.5` fixes it at 59% of the full height, because the canvas runs under the text. `FitCamera` already does this for portrait; drop the `CAMERA_Z` floor.
- **Touch:** every target at least 44px, safe-area insets kept.

## Decisions

All made by the planner on 2026-12-25 from the owner's brief; none confirmed by the owner yet.

- **No new features on screen.** No share button, calendar, eclipse view or city search. Flips if: the page should become a tool people return to daily.
- **Keep the ruler's 24-hour steps across daylight saving.** 8:25 pm becomes 9:25 pm in summer. The displayed time is true, and fixed steps stop the disk rolling, which `AGENTS.md` asks for. Known limit: a view near midnight can skip or repeat a ruler label at the change.
- **Keep Three.js.** One sphere and one light could be a single hand-written WebGL shader and save most of 235 KB, but that rewrites the part that already works. Flips if: load time on a mid-range phone is still poor after PR 3.
- **No cast shadows between craters.** Corrected normals already give a believable terminator. Flips if: the PR 3 result still looks flat beside a photograph.
- **Keep equirectangular maps.** The far side is wasted, but a longitude crop would leave a gap at the poles.

## Verification

| Covers | Check | Pass |
|---|---|---|
| Orbital maths | `npm run verify` | All pass, including the new daily-step check |
| 1 | `verify` loops every `Intl.supportedValuesOf("timeZone")` | Every zone resolves to its own coordinates, or its `PLACES` entry |
| 1 | Playwright, `America/Los_Angeles`, clock fixed at 2026-12-25T20:25Z | "below the horizon" after PR 2, a rise time after PR 4; never "5° up" |
| 2 | Playwright, geolocation granted | Trigger reads "Your location", no error |
| 3 | Playwright, `/textures/**` blocked | Plain moon and readout visible |
| 4 | Playwright, lose then restore context | Canvas brightness within 5% of before |
| 3 | Chromium with `--disable-3d-apis` | "3D view needs WebGL" and a working readout |
| 5, 15 | Playwright: 3000px sideways scroll; 20 quick PageDowns; PageDown at the start | Day 54 ±1; -140; stays at -730 |
| 6 | `curl -sI https://moon.blode.co/moon` after deploy | `location: https://blode.co/moon` |
| 7 | London, 1280x800 at 2x, clock fixed at 2027-01-01T20:26Z. In a clip of x 400, y 160, 480x440, count pixels with red over 40 where x is over 700 and y is 600 to 860 (device pixels). Re-derive the region after PR 4 moves the moon | 0 (today 435) |
| 8 | Bake script prints slope percentiles | Median 3 to 4°, p90 11 to 13° |
| 10, 11 | Screenshots at 390x664, 844x390, 1280x800, 1920x1080 | Moon and text never overlap; moon 75 to 85% of the short side of its area |
| 12, 13 | Held-touch test; height change 664 to 745 | 0px movement |
| 14 | Playwright, Auckland browser viewing New York | Ruler and readout name the same day |
| 17 | `grep -rl agentation .next/static` | No matches |
| Rendering | Full, quarter, crescent screenshots reviewed by the owner | Accepted |

**iPhone pass, by hand on the preview URL.** WebKit on Linux is not iOS Safari, and none of this plan's findings were checked in Safari.

1. Flick the moon: it coasts and settles on a day. Hold mid-scrub: nothing moves.
2. Swipe up from the moon: the page scrolls, and the moon does not jump as the toolbar shrinks.
3. Rotate both ways: nothing sits under the notch.
4. Open several heavy tabs, wait a minute, come back: the moon is still there.
5. Tap "Use my location": the prompt appears and the city changes.
6. VoiceOver: swipe up and down on the time control changes the day.

## Recovery

No stored data and no migrations. Each PR reverts on its own, and old textures stay in place until PR 3 has been live for a week. The vanity redirect is a permanent (308) one, so browsers that cached the bad target may keep it for a while after PR 2.

## Stop and ask if

- The 1,461-element scroller does not settle cleanly in iOS Safari. Try it on a phone before deleting the old scrubber.
- `verify` fails before any change is made.
- A new texture shows Mare Crisium anywhere but the upper right of a London full moon at transit; `TEXTURE_FIX` would then need recalibrating.

Record deviations in `docs/plans/moon-gold-standard.notes.md`.

## Needed from the owner

1. Are Vercel preview builds acceptable? They were switched off on purpose, and the iPhone pass depends on them.
2. Who does the iPhone pass, and on which model and iOS version?
