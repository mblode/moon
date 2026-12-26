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

## After step 4: contrast

- The owner found the live moon too flat next to a NASA render. Brightness from
  the darkest to the lightest tenth was 108 to 163; it is now about 100 to 217.
- The scattering law became lunar-Lambert, and the camera moved from about four
  moon radii away to the real 221.
- The disk now changes size with distance, and its ground dims away from full.
  Full supermoons are named, by Fred Espenak's rule.
- The tilt was audited against JPL Horizons and is right to 0.005 degrees. Being
  right was not enough: scrolling by whole days at one clock time still flipped the
  moon when it passed overhead or underfoot, which the owner reported from an
  iPhone. Other days now borrow the lean the moon has right now.
- Not modelled: shadows that peaks cast across the ground, eclipses, the reddening
  of a low moon, the extra glow within a few degrees of full, and the moon being
  hidden when it is below the horizon.
- The compass direction, height and next moonrise are gone, at the owner's
  request. The moon is drawn whether or not it is up, and nothing says which.
- The ruler has one mark per day, and time flows smoothly between them. Every step
  used to be 24 hours. Smooth time brought back a daily pulse in size of up to 3
  percent, so the viewpoint is held still along with the lean.
