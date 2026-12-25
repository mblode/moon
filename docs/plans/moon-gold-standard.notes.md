# Moon gold standard: what changed from the plan

- **PRs.** The plan document shipped with PR 1 (#9). PR 2 is #10, PR 3 is #11.
- **Bug 6 is not fixed.** The plan blamed `vercel.json`. In fact `moon.blode.co` is
  attached to the `blode-co` Vercel project, so nothing in this repo runs for it.
  Fix it there, or attach the domain to `moon`, whose rules are correct.
- **Playwright is pinned** to an exact version, to match the preinstalled browser.
- **The bake script** is `scripts/build-textures.mjs`, matching `build-zones.mjs`.
  Maps came out at 914 KB for colour and 1,273 KB for normals.
- **The light gate** is `smoothstep(-0.08, 0.02)`, not `(-0.03, 0.03)`, which cut the
  terminator off too sharply. Exposure is 1.5, not 2.2, which washed out the seas.
  The night-side check measures 0 with the gate and 25 without it.
- **`drei` is gone.** It was only loading textures.
- **The night-side test region** is now measured in moon radii from the disk's
  centre, so it follows the layout.
- **The toolbar test** (height 664 to 745, 0px movement) cannot be automated:
  Playwright has no collapsing toolbar, and resizing its window changes `svh` too.
  It is on the iPhone list instead.
- **The city picker's row** is two equal columns, so the picker stays put while the
  text beside it changes.
