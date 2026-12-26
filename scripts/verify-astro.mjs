/**
 * Cross-checks lib/astro.ts against independently-derived astronomy.
 *
 * Run with `npm run verify`. Node strips the TypeScript natively, so this
 * imports the real production module rather than a copy of it. Every check
 * below compares solveMoon against a *different* source of truth — closed-form
 * Meeus, or astronomy-engine functions solveMoon does not itself call — so a
 * sign error cannot pass by agreeing with itself.
 */
import { readFileSync } from "node:fs";

import {
  Body,
  Illumination,
  Libration,
  MakeTime,
  Observer,
  SearchMoonPhase,
  SiderealTime,
  Equator,
} from "astronomy-engine";

import {
  geocentricSubEarth,
  isSupermoon,
  LUNAR_SHARE,
  nextRise,
  solveMoon,
  steadyLean,
  steadyLon,
} from "../lib/astro.ts";
import { openAtlas, toMap } from "../lib/atlas.ts";
import { guessPlace, PLACES } from "../lib/location.ts";
import { ZONE_ALIASES, ZONES } from "../lib/zones.ts";

const DEG = Math.PI / 180;
const HOURS = Math.PI / 12;

const SITES = [
  ["London", 51.5074, -0.1278],
  ["Melbourne", -37.8136, 144.9631],
  ["Reykjavik", 64.1466, -21.9426],
  ["Quito", -0.1807, -78.4678],
  ["Tokyo", 35.6762, 139.6503],
  ["Cape Town", -33.9249, 18.4241],
];

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) {
    failures += 1;
  }
  console.log(
    `${ok ? "  ok  " : "  FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`
  );
};

/** Signed difference between two angles in degrees, in [-180, 180). */
const angDiff = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;

/** Meeus 48.5: position angle of the bright limb, measured east of north. */
function meeusChi(time, obs) {
  const m = Equator(Body.Moon, time, obs, true, true);
  const s = Equator(Body.Sun, time, obs, true, true);
  const a0 = m.ra * HOURS;
  const d0 = m.dec * DEG;
  const a1 = s.ra * HOURS;
  const d1 = s.dec * DEG;
  return (
    Math.atan2(
      Math.cos(d1) * Math.sin(a1 - a0),
      Math.sin(d1) * Math.cos(d0) -
        Math.cos(d1) * Math.sin(d0) * Math.cos(a1 - a0)
    ) / DEG
  );
}

/** Meeus 14.1: parallactic angle. */
function meeusQ(time, obs, lat, lon) {
  const m = Equator(Body.Moon, time, obs, true, true);
  const lst = (((SiderealTime(time) + lon / 15) % 24) + 24) % 24;
  const H = (lst - m.ra) * HOURS;
  const d0 = m.dec * DEG;
  return (
    Math.atan2(
      Math.sin(H),
      Math.tan(lat * DEG) * Math.cos(d0) - Math.sin(d0) * Math.cos(H)
    ) / DEG
  );
}

console.log(
  "\n1. Lit fraction vs Illumination() — 6h steps through 2026, 6 sites"
);
{
  let worst = 0;
  let worstAt = "";
  let n = 0;
  const end = Date.UTC(2027, 0, 1);
  for (let ms = Date.UTC(2026, 0, 1); ms < end; ms += 6 * 3600 * 1000) {
    const date = new Date(ms);
    const ref = Illumination(Body.Moon, MakeTime(date)).phase_fraction;
    for (const [site, lat, lon] of SITES) {
      const err = Math.abs(solveMoon({ date, lat, lon }).illumFraction - ref);
      n += 1;
      if (err > worst) {
        worst = err;
        worstAt = `${date.toISOString().slice(0, 16)} ${site}`;
      }
    }
  }
  // Tolerance covers genuine topocentric parallax: Illumination() is geocentric,
  // ours is from where the observer is standing. Ours is the more correct.
  check(
    `max error ${worst.toFixed(4)} over ${n} samples`,
    worst < 0.01,
    `worst at ${worstAt}`
  );
}

console.log("\n2. Bright limb angle vs independent Meeus chi - q");
{
  let worst = 0;
  let worstAt = "";
  for (let day = 0; day < 60; day += 1) {
    const date = new Date(Date.UTC(2026, 5, 1) + day * 13 * 3600 * 1000);
    const time = MakeTime(date);
    for (const [site, lat, lon] of SITES) {
      const obs = new Observer(lat, lon, 0);
      const sol = solveMoon({ date, lat, lon });
      // The identity: screen limb angle = -(chi - q), exactly.
      const resid = Math.abs(
        angDiff(
          sol.limbScreenAngleRad / DEG +
            (meeusChi(time, obs) - meeusQ(time, obs, lat, lon)),
          0
        )
      );
      if (resid > worst) {
        worst = resid;
        worstAt = `${date.toISOString().slice(0, 16)} ${site}`;
      }
    }
  }
  check(
    `max residual ${worst.toFixed(5)} deg`,
    worst < 0.01,
    `worst at ${worstAt}`
  );
}

console.log(
  "\n3. Sub-Earth point faces the camera, with diurnal libration present"
);
{
  let worstOffset = 0;
  let minOffset = Infinity;
  for (let day = 0; day < 40; day += 1) {
    const date = new Date(Date.UTC(2026, 2, 1) + day * 19 * 3600 * 1000);
    for (const [, lat, lon] of SITES) {
      const { bodyAxes } = solveMoon({ date, lat, lon });
      // Observer direction in scene coords is exactly +Z by construction, so
      // the sub-Earth selenographic latitude is asin(z.z) and longitude
      // atan2(y.z, x.z). Its offset from (0,0) is the libration.
      const off = Math.hypot(
        Math.asin(Math.max(-1, Math.min(1, bodyAxes.z[2]))) / DEG,
        Math.atan2(bodyAxes.y[2], bodyAxes.x[2]) / DEG
      );
      worstOffset = Math.max(worstOffset, off);
      minOffset = Math.min(minOffset, off);
    }
  }
  check(
    `libration offset stays within 12 deg (max ${worstOffset.toFixed(2)})`,
    worstOffset < 12
  );
  check(
    `libration is never identically zero (min ${minOffset.toFixed(3)} deg)`,
    minOffset > 0.001,
    "a zero would mean parallax/libration is not modelled"
  );
}

console.log(
  "\n4. Body frame vs Libration() — geocentric, so tolerance is tight"
);
{
  let worstLat = 0;
  let worstLon = 0;
  for (let day = 0; day < 60; day += 1) {
    const date = new Date(Date.UTC(2026, 0, 1) + day * 6 * 86_400_000);
    const ref = Libration(MakeTime(date));
    const got = geocentricSubEarth(date);
    worstLat = Math.max(worstLat, Math.abs(got.lat - ref.elat));
    worstLon = Math.max(worstLon, Math.abs(angDiff(got.lon, ref.elon)));
  }
  check(
    `sub-Earth latitude within 0.05 deg (max ${worstLat.toFixed(4)})`,
    worstLat < 0.05
  );
  check(
    `sub-Earth longitude within 0.05 deg (max ${worstLon.toFixed(4)})`,
    worstLon < 0.05
  );
}

console.log("\n5. Hemisphere flip — the claim the page makes");
{
  const date = SearchMoonPhase(
    45,
    MakeTime(new Date(Date.UTC(2026, 2, 1))),
    40
  ).date;
  const north = solveMoon({ date, lat: 51.5074, lon: -0.1278 });
  const south = solveMoon({ date, lat: -37.8136, lon: 144.9631 });
  const flip = Math.abs(
    angDiff(north.limbScreenAngleRad / DEG, south.limbScreenAngleRad / DEG)
  );
  check(
    `London vs Melbourne limb angle differs by ${flip.toFixed(1)} deg`,
    flip > 150 && flip <= 180,
    `${date.toISOString().slice(0, 16)}, lit ${north.illumFraction.toFixed(3)}`
  );
}

console.log("\n6. The phase name always matches the picture");
{
  const BRACKETS = {
    "New Moon": [0, 0.06],
    "Waxing Crescent": [0, 0.5],
    "First Quarter": [0.44, 0.56],
    "Waxing Gibbous": [0.5, 1],
    "Full Moon": [0.94, 1],
    "Waning Gibbous": [0.5, 1],
    "Last Quarter": [0.44, 0.56],
    "Waning Crescent": [0, 0.5],
  };
  let bad = 0;
  let example = "";
  const end = Date.UTC(2027, 0, 1);
  for (let ms = Date.UTC(2026, 0, 1); ms < end; ms += 3 * 3600 * 1000) {
    const date = new Date(ms);
    const sol = solveMoon({ date, lat: -37.8136, lon: 144.9631 });
    const [lo, hi] = BRACKETS[sol.phaseName];
    if (sol.illumFraction < lo - 0.02 || sol.illumFraction > hi + 0.02) {
      bad += 1;
      example ||= `${date.toISOString().slice(0, 16)} "${sol.phaseName}" at ${sol.illumFraction.toFixed(3)} lit`;
    }
  }
  check(
    `${bad} disagreements in a year of 3-hourly samples`,
    bad === 0,
    example
  );
}

console.log("\n7. Continuity — no branch cuts across a synodic month");
{
  // The scene frame is tied to the observer's zenith, so it legitimately
  // rotates fast when the moon transits near overhead — the same keyhole an
  // alt-az mount has. A flat "never moves more than X per step" bound would
  // therefore fail on correct output. What actually separates smooth-but-fast
  // motion from an atan2 branch cut is scaling: halve the timestep and smooth
  // motion halves with it, while a discontinuity does not shrink at all.
  const angleBetween = (a, b) =>
    Math.acos(
      Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
    ) / DEG;

  const sweep = (stepMs, pick) => {
    let worst = 0;
    let at = "";
    let prev = null;
    for (
      let ms = Date.UTC(2026, 6, 1);
      ms < Date.UTC(2026, 7, 1);
      ms += stepMs
    ) {
      const date = new Date(ms);
      const s = solveMoon({ date, lat: -37.8136, lon: 144.9631 });
      if (prev) {
        const a = angleBetween(pick(s), pick(prev));
        if (a > worst) {
          worst = a;
          at = date.toISOString().slice(0, 16);
        }
      }
      prev = s;
    }
    return { worst, at };
  };

  for (const [label, pick] of [
    ["sun direction", (s) => s.sunDir],
    ["lunar pole", (s) => s.bodyAxes.z],
  ]) {
    const coarse = sweep(10 * 60 * 1000, pick);
    const fine = sweep(5 * 60 * 1000, pick);
    const ratio = coarse.worst / fine.worst;
    check(
      `${label} scales with timestep (${coarse.worst.toFixed(3)} deg at 10min, ${fine.worst.toFixed(3)} at 5min, ratio ${ratio.toFixed(2)})`,
      ratio > 1.8 && ratio < 2.2,
      `worst at ${coarse.at}`
    );
  }
}

console.log("\n8. Known 2026 phase events");
{
  const EXPECT = [
    [0, "New Moon", 0],
    [90, "First Quarter", 0.5],
    [180, "Full Moon", 1],
    [270, "Last Quarter", 0.5],
  ];
  for (const [lon, name, lit] of EXPECT) {
    const date = SearchMoonPhase(
      lon,
      MakeTime(new Date(Date.UTC(2026, 5, 1))),
      40
    ).date;
    const sol = solveMoon({ date, lat: 51.5074, lon: -0.1278 });
    check(
      `${date.toISOString().slice(0, 16)} -> "${sol.phaseName}", ${(sol.illumFraction * 100).toFixed(1)}% lit`,
      sol.phaseName === name && Math.abs(sol.illumFraction - lit) < 0.01,
      `expected "${name}" near ${(lit * 100).toFixed(0)}%`
    );
  }
}

console.log("\n9. A scrub in whole days never steps over a principal phase");
{
  const PRINCIPAL = ["New Moon", "First Quarter", "Full Moon", "Last Quarter"];
  let missed = 0;
  let total = 0;
  let example = "";
  let previous = null;
  // Four hours of the day, since the step can land anywhere in the window.
  for (const hour of [0, 6, 12, 18]) {
    previous = null;
    for (let day = 0; day < 1461; day += 1) {
      const date = new Date(Date.UTC(2025, 0, 1 + day, hour));
      const sol = solveMoon({ date, lat: 51.5074, lon: -0.1278 });
      const quadrant = Math.floor(sol.elongationDeg / 90);
      if (previous && previous.quadrant !== quadrant) {
        total += 1;
        const name = PRINCIPAL[quadrant];
        if (previous.name !== name && sol.phaseName !== name) {
          missed += 1;
          example ||= `${date.toISOString().slice(0, 16)} skipped "${name}"`;
        }
      }
      previous = { name: sol.phaseName, quadrant };
    }
  }
  check(`${missed} of ${total} events skipped`, missed === 0, example);
}

console.log("\n10. Every timezone shows its own city's sky");
{
  const zones = Intl.supportedValuesOf("timeZone");
  const wrong = zones.filter((zone) => {
    const place = guessPlace(zone);
    const tz = ZONE_ALIASES[zone] ?? zone;
    const [lat, lon] = ZONES[tz] ?? [];
    const listed = PLACES.find((p) => p.tz === tz);
    return listed
      ? place !== listed
      : place.lat !== lat || place.lon !== lon || place.tz !== zone;
  });
  check(
    `${zones.length - wrong.length} of ${zones.length} zones resolve`,
    wrong.length === 0,
    wrong.slice(0, 5).join(", ")
  );
  // A few known by hand, so the table cannot be wrong in the same way twice.
  for (const [zone, name, lat, lon] of [
    ["America/Los_Angeles", "Los Angeles", 34, -118],
    ["Europe/Paris", "Paris", 49, 2],
    ["Asia/Calcutta", "Kolkata", 23, 88],
    ["Africa/Johannesburg", "Cape Town", -34, 18],
    ["America/Sao_Paulo", "São Paulo", -24, -47],
    ["UTC", "Melbourne", -38, 145],
  ]) {
    const place = guessPlace(zone);
    check(
      `${zone} -> ${place.name}`,
      place.name === name &&
        Math.abs(place.lat - lat) < 1 &&
        Math.abs(place.lon - lon) < 1
    );
  }
}

console.log("\n11. The next moonrise is when the moon comes up");
{
  let low = 90;
  let high = -90;
  let checked = 0;
  let missing = 0;
  for (const { lat, lon } of PLACES) {
    for (let day = 0; day < 365; day += 5) {
      const date = new Date(Date.UTC(2026, 0, 1 + day));
      const rise = nextRise({ date, lat, lon });
      if (!rise) {
        missing += Math.abs(lat) < 60 ? 1 : 0;
        continue;
      }
      checked += 1;
      const { altitudeDeg } = solveMoon({ date: rise, lat, lon });
      low = Math.min(low, altitudeDeg);
      high = Math.max(high, altitudeDeg);
    }
  }
  check(
    `${checked} rises, centre ${low.toFixed(3)} to ${high.toFixed(3)} deg`,
    // Above HORIZON_DEG in lib/astro.ts, and not yet clear of the horizon.
    low > -0.23 && high < 0
  );
  check(`${missing} missing below 60 degrees`, missing === 0);
}

console.log("\n12. The whole picture against JPL Horizons");
{
  // The other checks share astronomy-engine with the code they test. This one
  // shares nothing: the numbers are NASA's, saved in horizons.json.
  const horizons = JSON.parse(
    readFileSync(new URL("horizons.json", import.meta.url), "utf-8")
  );
  const worst = { face: 0, lit: 0, roll: 0, sun: 0 };
  const track = (key, value) => {
    worst[key] = Math.max(worst[key], Math.abs(value));
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const onMoon = (v, axes) => [dot(v, axes.x), dot(v, axes.y), dot(v, axes.z)];
  const fromLatLon = (lat, lon) => [
    Math.cos(lat * DEG) * Math.cos(lon * DEG),
    Math.cos(lat * DEG) * Math.sin(lon * DEG),
    Math.sin(lat * DEG),
  ];
  const apart = (a, b) =>
    Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) / DEG;

  let count = 0;
  for (const { lat, lon, rows } of horizons.sites) {
    for (const row of rows) {
      const [utc, az, el, lit, obsLon, obsLat, sunLon, sunLat, pole] = row;
      const s = solveMoon({ date: new Date(utc), lat, lon });
      count += 1;
      track(
        "face",
        apart(onMoon([0, 0, 1], s.bodyAxes), fromLatLon(obsLat, obsLon))
      );
      track(
        "sun",
        apart(onMoon(s.sunDir, s.bodyAxes), fromLatLon(sunLat, sunLon))
      );
      track("lit", s.illumFraction * 100 - lit);

      // Which way is celestial north on screen, for someone facing the moon with
      // the zenith up? In east-north-up axes, from the moon's own place in the sky.
      const moon = [
        Math.cos(el * DEG) * Math.sin(az * DEG),
        Math.cos(el * DEG) * Math.cos(az * DEG),
        Math.sin(el * DEG),
      ];
      const right = cross(moon, [0, 0, 1]);
      const up = cross(right, moon);
      const north = [0, Math.cos(lat * DEG), Math.sin(lat * DEG)];
      const northOnScreen = Math.atan2(dot(north, right), dot(north, up)) / DEG;
      // Position angles run toward east, which is anticlockwise on the sky.
      const roll = Math.atan2(s.bodyAxes.z[0], s.bodyAxes.z[1]) / DEG;
      track("roll", angDiff(roll, northOnScreen - pole));
    }
  }
  const detail = (key) => `worst ${worst[key].toFixed(3)} over ${count}`;
  check("the right face is toward you", worst.face < 0.05, detail("face"));
  check("it is turned the right way up", worst.roll < 0.05, detail("roll"));
  check("the sun is over the right spot", worst.sun < 0.05, detail("sun"));
  check("the lit percentage matches", worst.lit < 0.05, detail("lit"));
}

console.log("\n13. Size and brightness against JPL Horizons, and supermoons");
{
  const { sites } = JSON.parse(
    readFileSync(new URL("horizons.json", import.meta.url), "utf-8")
  );

  /** The whole disk's light, added up point by point with the shader's law. */
  const diskLight = (phaseDeg) => {
    const rad = phaseDeg * DEG;
    const share = Math.max(
      0,
      LUNAR_SHARE.reduce((sum, k, i) => sum + k * phaseDeg ** i, 0)
    );
    const steps = 160;
    let sum = 0;
    let points = 0;
    for (let i = 0; i < steps; i += 1) {
      for (let j = 0; j < steps; j += 1) {
        const x = ((i + 0.5) / steps) * 2 - 1;
        const y = ((j + 0.5) / steps) * 2 - 1;
        const mu = Math.sqrt(1 - x * x - y * y);
        if (mu > 0) {
          points += 1;
          const mu0 = Math.max(0, x * Math.sin(rad) + mu * Math.cos(rad));
          sum += (share * 2 * mu0) / (mu0 + mu) + (1 - share) * mu0;
        }
      }
    }
    return sum / points;
  };

  let size = 0;
  const offsets = [];
  for (const { lat, lon, rows } of sites) {
    for (const row of rows) {
      const [magnitude, arcsec] = row.slice(9);
      const s = solveMoon({ date: new Date(row[0]), lat, lon });
      const ours = (2 * Math.asin(1 / s.distance) * 3600) / DEG;
      size = Math.max(size, Math.abs(ours / arcsec - 1));
      const phase = Math.acos(s.sunDir[2]) / DEG;
      // Past 150 degrees groundBrightness deliberately stops following the curve.
      if (phase < 150) {
        const light = (diskLight(phase) * s.groundBrightness) / s.distance ** 2;
        offsets.push(-2.5 * Math.log10(light) - magnitude);
      }
    }
  }
  const mean = offsets.reduce((a, b) => a + b) / offsets.length;
  const spread = Math.max(...offsets.map((o) => Math.abs(o - mean)));
  check("apparent size", size < 0.001, `worst ${(size * 100).toFixed(3)}%`);
  check(
    "total light, up to a constant",
    spread < 0.02,
    `worst ${spread.toFixed(4)} magnitudes over ${offsets.length}`
  );

  // Every full supermoon from 2024 to 2029 in Fred Espenak's table:
  // astropixels.com/ephemeris/moon/fullperigee2001.html
  const published =
    "2024-08-19 2024-09-18 2024-10-17 2024-11-15 2025-10-07 2025-11-05 2025-12-04 2026-01-03 2026-11-24 2026-12-24 2027-01-22 2027-02-20 2028-01-12 2028-02-10 2028-03-11 2028-04-09 2029-01-30 2029-02-28 2029-03-30 2029-04-28 2029-05-27";
  const found = [];
  let fulls = 0;
  let full = SearchMoonPhase(180, new Date("2024-01-01T00:00:00Z"), 40);
  while (full.date.getUTCFullYear() < 2030) {
    fulls += 1;
    if (isSupermoon(full.date)) {
      found.push(full.date.toISOString().slice(0, 10));
    }
    full = SearchMoonPhase(180, full.AddDays(20), 40);
  }
  check(
    "supermoons match the published table",
    found.join(" ") === published,
    `${found.length} of ${fulls} full moons`
  );
}

console.log("\n14. The moon never flips while you scroll through the days");
{
  const roll = (s) => Math.atan2(s.bodyAxes.z[0], s.bodyAxes.z[1]) / DEG;
  const DAY = 86_400_000;
  // The moment of the reported flip, then other hours and seasons.
  const moments = [
    "2026-12-25T22:07:00Z",
    "2026-12-26T14:00:00Z",
    "2027-06-11T06:00:00Z",
  ];
  let held = 0;
  let free = 0;
  let nowError = 0;
  let upNow = 0;
  for (const { lat, lon } of PLACES) {
    for (const moment of moments) {
      const now = new Date(moment);
      const lean = steadyLean({ date: now, lat, lon });
      const truth = solveMoon({ date: now, lat, lon });
      if (truth.altitudeDeg > 0) {
        upNow += 1;
        const shown = solveMoon({ date: now, lat, lean, lon });
        nowError = Math.max(
          nowError,
          Math.abs(angDiff(roll(shown), roll(truth)))
        );
      }
      let last = null;
      for (let day = 0; day <= 60; day += 1) {
        const date = new Date(now.getTime() + day * DAY);
        const next = {
          free: roll(solveMoon({ date, lat, lon })),
          held: roll(solveMoon({ date, lat, lean, lon })),
        };
        if (last) {
          held = Math.max(held, Math.abs(angDiff(next.held, last.held)));
          free = Math.max(free, Math.abs(angDiff(next.free, last.free)));
        }
        last = next;
      }
    }
  }
  check(
    "it turns only slightly from one day to the next",
    held < 8,
    `at most ${held.toFixed(1)} deg; ${free.toFixed(0)} without holding the lean`
  );
  check(
    "right now, the lean is the true one",
    upNow > 0 && nowError < 1e-6,
    `${upNow} skies with the moon up`
  );
}

console.log(
  "\n15. The moon changes smoothly while you scrub through the hours"
);
{
  // One pixel of the ruler at a time, for a month.
  const PX = 1 / 56;
  const now = Date.parse("2026-12-26T01:17:00Z");
  const sweep = (steady) => {
    let turn = 0;
    let size = 0;
    for (const { lat, lon } of PLACES) {
      const lean = steadyLean({ date: new Date(now), lat, lon });
      let last = null;
      for (let day = 0; day <= 30; day += PX) {
        const next = solveMoon({
          date: new Date(now + day * 86_400_000),
          lat,
          lean,
          lon: steady ? steadyLon(lon, day) : lon,
        });
        if (last) {
          size = Math.max(size, Math.abs(next.distance / last.distance - 1));
          for (const axis of ["x", "y", "z"]) {
            const [a, b] = [next.bodyAxes[axis], last.bodyAxes[axis]];
            const gap = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            turn = Math.max(turn, gap / DEG);
          }
        }
        last = next;
      }
    }
    return { size: size * 100, turn };
  };
  const held = sweep(true);
  const free = sweep(false);
  check(
    "a pixel of travel never makes it jump or pulse",
    // The turn is check 14's limit for a day, spread over the day's pixels.
    held.size < 0.05 && held.turn < 8 * PX,
    `at most ${held.size.toFixed(3)}% in size and ${held.turn.toFixed(3)} deg; ` +
      `${free.size.toFixed(3)}% and ${free.turn.toFixed(3)} deg without holding the viewpoint`
  );
  check(
    "right now, you stand where you really are",
    PLACES.every(({ lon }) => Math.abs(steadyLon(lon, 0) - lon) < 1e-9)
  );
}

// 16. The pin map: every city on its own clock, and under its own pin.
{
  console.log("\n16. Cities");
  const { nearest, search } = await openAtlas();
  const all = new Set();
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    for (const city of search(letter)) {
      all.add(city);
    }
  }
  const JANUARY = new Date("2026-01-15T12:00:00Z");
  const hours = (tz) =>
    (Date.parse(`${JANUARY.toLocaleString("en-US", { timeZone: tz })} UTC`) -
      JANUARY) /
    3_600_000;
  const slip = ({ lon, tz }) =>
    Math.abs(((hours(tz) - lon / 15 + 36) % 24) - 12);
  const worst = [...all].toSorted((a, b) => slip(b) - slip(a))[0];
  check(
    "big cities keep a clock that suits their sun",
    slip(worst) < 3.5,
    `${all.size} cities, at most ${slip(worst).toFixed(1)} hours out, in ${worst.name}`
  );
  // Natural Earth has these four on other continents' clocks.
  const clocks = {
    Cardiff: "Europe/London",
    Lagos: "Africa/Lagos",
    Montevideo: "America/Montevideo",
    Prague: "Europe/Prague",
  };
  check(
    "the source's wrong timezones stay fixed",
    Object.entries(clocks).every(([name, tz]) => search(name)[0].tz === tz)
  );
  const missed = PLACES.filter((place) => {
    const { x, y } = toMap(place);
    return nearest(x, y).name !== place.name;
  });
  check(
    "a pin dropped on a city finds that city",
    missed.length === 0,
    missed.map(({ name }) => name).join(", ")
  );
}

console.log(
  failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`
);
// Any throw from solveMoon crashes the run, which is the last check: no exceptions.
process.exit(failures === 0 ? 0 : 1);
