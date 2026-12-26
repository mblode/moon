# AGENTS.md — moon

Real-time 3D lunar visualisation at <https://blode.co/moon>. Next.js 16 App
Router, React 19, Tailwind v4 with Blode UI, Three.js via `@react-three/fiber`
orbital maths from `astronomy-engine`. No backend. `npm run verify`
cross-checks the orbital maths against independent astronomy, and Playwright
covers what only a browser can show.

## Commands

```bash
npm run dev           # next dev, localhost:3000/moon
npm run build         # next build (runs tsc)
npm run start         # serve the production build
npm run lint          # ultracite check  (oxlint + oxfmt, not Biome)
npm run format        # ultracite fix
npm run check-types   # tsc --noEmit
npm run verify        # cross-check solveMoon against closed-form astronomy
npm run test:e2e      # Playwright against the production build; build first
```

`next build` runs the project-local `tsc` CLI, so a type error fails the build.
Diagnostics are raw `tsc` output with no Next code frames. On a fresh clone run
`build` before `check-types`: Next generates the types it needs.

CI (`.github/workflows/ci.yml`) runs all of this on every pull request, with the
browser tests in Chromium and WebKit. Linux WebKit is not iOS Safari, so a change
to scrolling, layout or WebGL still needs a look on a real iPhone, using the
Vercel preview.

## Layout

```
app/layout.tsx              Inter + Geist Mono via next/font/google, all metadata, Agentation
app/page.tsx                server component: h1, prose, footer, JSON-LD
app/globals.css             Tailwind v4 theme + the few non-utility rules
components/moon-app.tsx     "use client": state, layout, readouts
components/time-scrubber.tsx  the scroll surface, and the ruler that follows it
components/moon-scene.tsx   "use client": the r3f scene
components/ui/              Blode UI (shadcn registry) button, spinner
lib/astro.ts                all orbital maths -> MoonSolution
components/place-picker.tsx  the panel with the pin map and the city search
lib/location.ts             where the viewer is
lib/atlas.ts                finds cities, by name or by where the pin fell
lib/cities.ts               generated: 7,342 cities and the coastline
scripts/build-cities.mjs    regenerates lib/cities.ts from Natural Earth
lib/zones.ts                generated: every IANA timezone's coordinates
scripts/build-zones.mjs     regenerates lib/zones.ts from tzdata
scripts/verify-astro.mjs    the checks behind `npm run verify`
tests/                      Playwright browser tests
public/textures/            NASA colour and normal maps, baked (WebP)
scripts/build-textures.mjs  bakes them from NASA's source TIFFs
```

There is no `src/`, per the scaffold convention; `@/*` resolves from the repo
root. The prose lives in `app/page.tsx` as a server component, so unlike the
old Vite build it is server-rendered rather than hand-written into a static
`index.html`.

## It ships as a blode.co zone

`next.config.ts` sets `basePath: "/moon"`; blode.co proxies `/moon` to this
deployment. Change it and every asset 404s under the real URL. Note this means
the dev server serves the app at `localhost:3000/moon`, not at `/`.

Asset paths in **JSX** are basePath-rewritten by `next/image` and `next/font`,
but a raw string handed to a loader is not: the texture URLs in
`lib/textures.ts` include the `/moon` prefix by hand because
`TextureLoader` never sees Next's rewriting.

`vercel.json` also pins `"framework": "nextjs"`. That is load-bearing, not
decoration: the Vercel project was created for the Vite build and its dashboard
preset is still `Vite`, which would run the build and then look for Vite's
output. The field overrides the preset from inside the repo. Verify a config
change with `vercel build`, which produces `.vercel/output` exactly as the real
deploy would.

`next.config.ts` can redirect the retired `moon.blode.co` onto `blode.co/moon`,
but only while that domain is attached to this Vercel project. In December 2026
it was attached to `blode-co`, so that project's redirect is the live one. Keep
these rules out of `vercel.json`, whose redirects run first. There is deliberately no
rule for the zone origin itself — blode.co proxies to it, so a redirect there
would loop.

## Conventions

- **The phase is computed, never animated.** `lib/astro.ts` derives the sun
  direction and the mesh orientation from real Sun/Moon geometry for a given date
  and observer. Do not replace any of it with a keyframed, mean-cycle or
  texture-swapped approximation; being actually correct for the viewer's time and
  place is the whole point of the page. An earlier version synthesised the light
  direction from a mean 29.53-day cycle and was wrong by up to 0.17 of the lit
  disk, while the label beside it came from the real ephemeris.
- **Run `npm run verify` after touching `astro.ts`.** It checks the lit fraction
  against `Illumination()`, and the on-screen bright-limb angle against a
  closed-form Meeus chi and q implemented independently inside the script, so a
  sign error cannot pass by agreeing with itself.
- **The scene frame is zenith-up, not north-up.** +Y is the observer's zenith,
  which is what makes a crescent lean differently from Melbourne than from
  London. A north-up frame would flatten that difference and kill the page's
  whole claim.
- **Your viewpoint is true for now, and other moments borrow it.** The earth's
  spin turns the moon right over once a day, and carries you nearer and further so
  the disk pulses. `steadyLean` and `steadyLon` hold both still while you scrub.
  While the moon is down it uses the lean it will rise with. The phase always
  belongs to the moment on screen; away from now, its size can be up to about 3
  percent off what you would see at that exact hour.
- **The moon is tidally locked in the scene.** The mesh holds still and the light
  direction moves around it, which is how phases work physically. Rotating the
  moon instead would look similar and be wrong.
- **The moon uses the lunar-Lambert law, not three's Lambert.** Regolith throws
  light back toward the sun, so a full moon is lit evenly to its edge instead of
  looking like a shaded ball. `LUNAR_BRDF` in `moon-scene.tsx` blends that with
  Lambert by phase angle, using USGS coefficients. Reverting to a stock material
  to "simplify" brings the ball back.
- **Geometry is physics; contrast and exposure are photography.** The last lines
  of `LUNAR_BRDF` add contrast to the ground, never to the light, so the
  terminator stays where the geometry puts it. A test holds the contrast.
- **The camera stands at the moon's real distance with a fixed zoom**, so a
  supermoon is drawn bigger in true proportion. Fitting the disk to its box
  instead would make every moon the same size.
- **A supermoon's ground is no brighter.** It gives more light only because it
  covers more sky, so distance must not touch `groundBrightness`. Phase does: a
  half moon's ground really is dimmer, eased by a cube root for the screen.
- **Checks 12 and 13 in `npm run verify` compare against JPL Horizons**, saved
  in `scripts/horizons.json`. They are the only ones that share no code with
  astronomy-engine, so keep them.
- **Southern-hemisphere orientation is real behaviour, not a detail.** It falls
  out of the zenith-up frame above, so a crescent leans the right way below the
  equator. Anything touching phase naming or orientation needs checking at a
  southern latitude, not just the default; `npm run verify` asserts the London to
  Melbourne flip is between 150 and 180 degrees.
- **Location comes from the timezone, not from a geocoder.** `Intl` gives a zone
  with no permission prompt and no third-party request, and geolocation is only
  requested once the visitor asks for it. `lib/zones.ts` turns the zone into
  coordinates. A name must never appear over another city's sky: that bug showed
  Melbourne's moon to 411 of 418 timezones. Look zones up by id, never by city
  name. The picker stays as the way to correct a wrong guess.
- **The pin always lands on a city.** So the name, the clock and the sky agree,
  and no map service is ever told where someone looked. Natural Earth's own
  timezones are wrong for a few cities (Prague is on Chicago's clock), so
  `scripts/build-cities.mjs` checks each against its country's zones. Only
  `openAtlas` may import `lib/cities.ts`, and lazily: it is 280 KB.
- **The panel must not cover the moon.** Watching it turn as you drag the pin is
  the point. iOS slides its keyboard over the page without telling CSS, so the
  panel follows `visualViewport` instead.
- **The panel is never blank.** Loading, a failed load and no match each say so
  over the map or the results, whichever is showing, and offer the way out.
- **One scroller owns time, and nothing snaps.** `TimeScrubber` is a transparent
  native scroller over the moon and readout; the ruler is only drawn from its
  position. Touch and trackpads keep the browser's own momentum, which on an
  iPhone is Apple's; a mouse drag gets the same curve. The owner asked for smooth
  time, so do not add snap points, a second scroller or a settle timer: snapping
  also made long scrolls bounce back and the moon move under a held finger. The
  accessible control is the invisible `<input type="range">` on the ruler, which
  moves in whole days.
- **One layout, sized in `svh`.** The first screen is a normal block, so prose
  follows it and Safari's toolbar cannot resize the moon. The only variant is
  `short`, a phone on its side. The disk fills 80 percent of the shorter side of
  its own box, so moving the box is how you move the moon.
- **Keep the screen this small.** Phase, date, ruler, city. The owner
  asked for as simple as possible, no simpler.
- **The `<h1>` lives in `app/page.tsx`.** It is off-screen because the
  visualisation is the title treatment.
- **Nothing in the scene may take down the page.** A failed texture falls back to
  the plain sphere, missing WebGL shows a line of text, and a restored context
  asks for a new frame. r3f creates its renderer outside React, so an error
  boundary cannot catch a missing WebGL.
- **`TEXTURE_FIX` in `moon-scene.tsx` is calibrated, not guessed.** It encodes
  which selenographic longitude sits at u=0 for this specific map product. If the
  maps are ever replaced, recalibrate it from the image rather than by eye.
- **Textures are baked, not edited.** `scripts/build-textures.mjs` makes both
  4096x2048 maps, 2.2 MB together, from NASA's CGI Moon Kit. Slopes are real, so
  `normalScale` stays at 1. `/textures/*` is cached for a year, so a changed map
  needs a new name. `app/page.tsx` preloads both. Adding more is the most likely
  way to regress load time on this page. `moon_*.webp` are the old maps, kept
  briefly for visitors with an open tab.
- **There is deliberately no displacement map.** Relief comes from the normal map.
  Ordinary limb relief, a kilometre or two, is about a pixel at this size.
- **Testing in a background tab shows a black canvas.** Chrome suspends
  `requestAnimationFrame` in hidden tabs, so WebGL never draws while the DOM keeps
  updating. Foreground the window before concluding the scene is broken.
- **Cache Components bans clock reads during render.** `Date.now()`, `new Date()`
  and `Math.random()` are hard build errors in server *and* client components,
  which is why `MoonApp` starts with `nowMs = null` and fills it in an effect,
  and why `solveMoon` has no `new Date()` fallback. The timezone guess is
  deferred the same way, since a server-side read would not match the client.
- **The scene is `dynamic(..., { ssr: false })`.** r3f has no SSR path and WebGL
  has nothing to draw on the server.
