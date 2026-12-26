import {
  type Apsis,
  ApsisKind,
  Body,
  Equator,
  GeoVector,
  Horizon,
  KM_PER_AU,
  MakeTime,
  MoonPhase,
  NextLunarApsis,
  Observer,
  RotateVector,
  RotationAxis,
  Rotation_EQJ_EQD,
  SearchLunarApsis,
  SearchMoonPhase,
  SearchRiseSet,
  SiderealTime,
  Vector,
} from "astronomy-engine";

export interface Inputs {
  date: Date;
  lat: number;
  lon: number;
  elev?: number;
  /** Hold the moon at this lean instead of its true one. See steadyLean. */
  lean?: number;
}

type Vec3 = [number, number, number];

/**
 * Everything the renderer needs, already expressed in scene coordinates.
 *
 * The scene frame is the observer's view: +X is screen right, +Y is the
 * observer's zenith, +Z points back at the camera. Screen-up being the *zenith*
 * rather than celestial north is what makes a crescent lean differently from
 * Melbourne than from London — the equatorial bright-limb angle is nearly the
 * same at both sites, and the whole ~180 degree flip lives in the fact that a
 * southern observer's zenith points the other way relative to the pole.
 */
export interface MoonSolution {
  /** Moon -> Sun unit vector. Place the directional light along this. */
  sunDir: Vec3;

  /** Lunar body frame: x at selenographic (0N, 0E), y at (0N, 90E), z lunar north. */
  bodyAxes: { x: Vec3; y: Vec3; z: Vec3 };

  /** Lit fraction of the visible disk, 0..1. Derived from sunDir, so the number
      beside the moon can never disagree with the moon. */
  illumFraction: number;

  /** Which way is up: degrees from celestial north to the top of the picture,
      turning toward celestial west. */
  lean: number;

  /** From you to the moon's centre, in moon radii. */
  distance: number;

  /** How brightly sunlit ground shines, against 1 at an average full moon. */
  groundBrightness: number;

  altitudeDeg: number;

  /** Bright limb angle on screen, radians clockwise from vertical. */
  limbScreenAngleRad: number;

  /** Sun-Moon ecliptic elongation: 0 new, 90 first quarter, 180 full, 270 last. */
  elongationDeg: number;
  isWaxing: boolean;
  phaseName: string;
}

const DEG = Math.PI / 180;
const HOURS = Math.PI / 12;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 =>
  scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Right ascension (hours) + declination (degrees) -> unit vector. */
function eq2vec(raHours: number, decDeg: number): Vec3 {
  const ra = raHours * HOURS;
  const dec = decDeg * DEG;
  const cosDec = Math.cos(dec);
  return [cosDec * Math.cos(ra), cosDec * Math.sin(ra), Math.sin(dec)];
}

/** Rotate a vector between astronomy-engine reference frames. */
function rotate(rotation: ReturnType<typeof Rotation_EQJ_EQD>, v: Vec3): Vec3 {
  const out = RotateVector(rotation, new Vector(v[0], v[1], v[2], MakeTime(0)));
  return [out.x, out.y, out.z];
}

/**
 * Phase names key off the true ecliptic elongation rather than the lit
 * fraction. Lit fraction changes too slowly near the quarters to bracket them:
 * the old `abs(fraction - 0.5) < 0.05` test called a ~3 day span "First
 * Quarter". The elongation grows by up to 14.4 degrees a day, so 7.5 either side is
 * the smallest window a scrub in whole days cannot step over.
 */
function nameOf(elongationDeg: number): string {
  // Signed angular distance to the target, in [-180, 180).
  const near = (target: number) =>
    Math.abs(((((elongationDeg - target) % 360) + 540) % 360) - 180) < 7.5;

  if (near(0)) {
    return "New Moon";
  }
  if (near(90)) {
    return "First Quarter";
  }
  if (near(180)) {
    return "Full Moon";
  }
  if (near(270)) {
    return "Last Quarter";
  }
  if (elongationDeg < 90) {
    return "Waxing Crescent";
  }
  if (elongationDeg < 180) {
    return "Waxing Gibbous";
  }
  if (elongationDeg < 270) {
    return "Waning Gibbous";
  }
  return "Waning Crescent";
}

const MOON_RADIUS_KM = 1737.4;

/** How much of the surface's scattering is lunar rather than plain Lambert, as a
    polynomial in the phase angle in degrees. From USGS ISIS, LunarLambertMcEwen. */
export const LUNAR_SHARE = [1, -0.019, 0.000242, -0.00000146] as const;

/**
 * Average brightness of the sunlit ground at a phase angle, against 1 at full.
 *
 * A half moon gives a tenth of a full moon's light from half its area, so its
 * ground really is dimmer. The total light is the standard magnitude curve, the
 * one JPL Horizons uses. Dividing it by what the scattering law alone would send
 * from that shape leaves the part the law does not explain.
 *
 * Your distance is missing on purpose. A nearer moon covers more sky, and that is
 * the whole reason it gives more light: the ground itself looks no brighter.
 */
export function groundBrightness(phaseAngle: number): number {
  // Past 150 degrees the curve is an extrapolation and the ratio runs away.
  const deg = Math.min(150, phaseAngle);
  const total = 10 ** (-0.4 * (0.026 * deg + 4e-9 * deg ** 4));
  const [a, b, c, d] = LUNAR_SHARE;
  const share = Math.max(0, a + deg * (b + deg * (c + deg * d)));
  const rad = deg * DEG;
  // Each law summed over the visible disk.
  const lunar =
    deg < 1e-3
      ? 1
      : 1 -
        Math.sin(rad / 2) * Math.tan(rad / 2) * Math.log(1 / Math.tan(rad / 4));
  const lambert =
    ((2 / 3) * (Math.sin(rad) + (Math.PI - rad) * Math.cos(rad))) / Math.PI;
  return total / (share * lunar + (1 - share) * lambert);
}

export function solveMoon(i: Inputs): MoonSolution {
  // No `new Date()` fallback here: solveMoon runs inside a useMemo during
  // render, and Cache Components makes a clock read there a hard build error.
  // Callers own the date.
  const time = MakeTime(i.date);
  const obs = new Observer(i.lat, i.lon, i.elev ?? 0);

  // Both bodies in the same frame — topocentric, of date, aberration corrected.
  // Mixing geocentric J2000 with topocentric of-date is what left the previous
  // bright-limb angle with a residual error.
  const moon = Equator(Body.Moon, time, obs, true, true);
  const sun = Equator(Body.Sun, time, obs, true, true);

  const uM = eq2vec(moon.ra, moon.dec); // observer -> Moon
  const sunDirEq = normalize(
    sub(scale(eq2vec(sun.ra, sun.dec), sun.dist), scale(uM, moon.dist))
  ); // Moon -> Sun

  // The observer's zenith sits at RA = local sidereal time, Dec = latitude.
  const lst = (((SiderealTime(time) + i.lon / 15) % 24) + 24) % 24;
  const zenith = eq2vec(lst, i.lat);

  // Scene basis. Note `cross(uM, up)` and not the reverse: with north as up, a
  // moon on the celestial equator must put *west* on screen right, because you
  // are looking at the sky rather than down at a map.
  const forward = scale(uM, -1);
  const pole: Vec3 = [0, 0, 1];
  const north = normalize(sub(pole, scale(uM, dot(pole, uM))));
  const west = cross(uM, north);
  // Straight overhead there is genuinely no "up", and atan2(0, 0) gives north.
  const lean =
    i.lean ?? Math.atan2(dot(zenith, west), dot(zenith, north)) / DEG;
  const up = normalize(
    add(scale(north, Math.cos(lean * DEG)), scale(west, Math.sin(lean * DEG)))
  );
  const right = normalize(cross(uM, up));
  const toScene = (v: Vec3): Vec3 => [
    dot(v, right),
    dot(v, up),
    dot(v, forward),
  ];

  const sunDir = toScene(sunDirEq);
  const phaseAngle = Math.acos(Math.min(1, Math.max(-1, sunDir[2]))) / DEG;

  // Lunar body frame from the IAU rotation model, which already contains both
  // optical and diurnal libration — no separate Libration() call needed.
  const axis = RotationAxis(Body.Moon, time);
  const poleEqj: Vec3 = [axis.north.x, axis.north.y, axis.north.z];
  const node = normalize(cross([0, 0, 1], poleEqj));
  const spin = axis.spin * DEG;
  const primeEqj = normalize(
    sub(
      scale(node, Math.cos(spin)),
      scale(cross(poleEqj, node), -Math.sin(spin))
    )
  );

  const eqjToEqd = Rotation_EQJ_EQD(time);
  const poleScene = toScene(rotate(eqjToEqd, poleEqj));
  const primeScene = toScene(rotate(eqjToEqd, primeEqj));

  const elongationDeg = MoonPhase(time);
  const horizon = Horizon(time, obs, moon.ra, moon.dec, "normal");

  return {
    sunDir,
    bodyAxes: {
      x: primeScene,
      y: cross(poleScene, primeScene),
      z: poleScene,
    },
    // Rotation preserves angles, so the phase angle is just sunDir's component
    // along the view direction. Lit fraction of a sphere is (1 + cos phase) / 2.
    illumFraction: (1 + sunDir[2]) / 2,
    lean,
    distance: (moon.dist * KM_PER_AU) / MOON_RADIUS_KM,
    groundBrightness: groundBrightness(phaseAngle) / sun.dist ** 2,
    altitudeDeg: horizon.altitude,
    limbScreenAngleRad: Math.atan2(sunDir[0], sunDir[1]),
    elongationDeg,
    isWaxing: elongationDeg < 180,
    phaseName: nameOf(elongationDeg),
  };
}

/** The moon's upper edge clears the horizon while its centre is still just
 *  below. `npm run verify` checks that nextRise always lands above this, so
 *  steadyLean never takes a moon that has just risen for one still down. */
const HORIZON_DEG = -0.23;

/**
 * When the moon next comes up, or null near the poles, where it can stay down
 * for days. Two days ahead rather than one, because moonrise slips by most of an
 * hour a day and some days have none.
 */
export function nextRise({ date, lat, lon, elev = 0 }: Inputs): Date | null {
  const observer = new Observer(lat, lon, elev);
  return SearchRiseSet(Body.Moon, observer, 1, date, 2)?.date ?? null;
}

/**
 * The lean to draw every day at, given the moment you are looking.
 *
 * The moon turns as it crosses the sky, and at one clock time it is in a
 * different part of the sky each day. Drawn at its true lean it would turn right
 * over once a day as you scrub. So the lean is true for now, and other moments
 * borrow it.
 *
 * While the moon is down there is no lean to see, so use the one it rises with.
 */
export function steadyLean({ date, lat, lon }: Inputs): number {
  const now = solveMoon({ date, lat, lon });
  if (now.altitudeDeg > HORIZON_DEG) {
    return now.lean;
  }
  const rise = nextRise({ date, lat, lon });
  return rise ? solveMoon({ date: rise, lat, lon }).lean : now.lean;
}

/** How far the earth turns under the moon in a day: its spin, less the moon's own
 *  mean motion. The moon laps you every 24 hours 50 minutes, not every 24. */
const TURN_UNDER_MOON = 360.985_647 - 13.176_396;

/**
 * Where to stand to keep the moon in the same part of the sky, some days from now.
 *
 * Over a day the earth carries you nearer to the moon and away again, and shows
 * you slightly round each side of it. Scrubbed smoothly, that made the disk pulse
 * once a day. So, like the lean, your viewpoint is true for now and other moments
 * borrow it.
 */
export function steadyLon(lon: number, days: number): number {
  const turned = lon - days * TURN_UNDER_MOON;
  return ((((turned + 180) % 360) + 360) % 360) - 180;
}

/**
 * Geocentric sub-Earth point, in selenographic degrees. Only used by the
 * verification script, which needs a geocentric figure to compare against
 * astronomy-engine's own Libration() — solveMoon's body frame is topocentric,
 * so it legitimately differs from that by up to a degree of diurnal libration.
 */
export function geocentricSubEarth(date: Date): { lat: number; lon: number } {
  const time = MakeTime(date);
  const axis = RotationAxis(Body.Moon, time);
  const pole: Vec3 = [axis.north.x, axis.north.y, axis.north.z];
  const node = normalize(cross([0, 0, 1], pole));
  const spin = axis.spin * DEG;
  const prime = normalize(
    sub(scale(node, Math.cos(spin)), scale(cross(pole, node), -Math.sin(spin)))
  );
  const g = GeoVector(Body.Moon, time, true);
  const toEarth = normalize([-g.x, -g.y, -g.z]);
  return {
    lat: Math.asin(dot(toEarth, pole)) / DEG,
    lon:
      Math.atan2(dot(toEarth, cross(pole, prime)), dot(toEarth, prime)) / DEG,
  };
}

/**
 * Whether the full moon nearest this date is a supermoon: at least 90% of the way
 * from that orbit's farthest point to its closest. This is Fred Espenak's rule,
 * and `npm run verify` checks it against his published table.
 */
export function isSupermoon(date: Date): boolean {
  const DAYS = 86_400_000;
  const full = SearchMoonPhase(180, new Date(date.getTime() - 3 * DAYS), 6);
  if (!full) {
    return false;
  }
  // The closest and farthest points on either side, keeping the nearest of each.
  const nearest: Partial<Record<ApsisKind, Apsis>> = {};
  let apsis = SearchLunarApsis(full.AddDays(-28));
  while (apsis.time.ut < full.ut + 28) {
    const best = nearest[apsis.kind];
    if (
      !best ||
      Math.abs(apsis.time.ut - full.ut) < Math.abs(best.time.ut - full.ut)
    ) {
      nearest[apsis.kind] = apsis;
    }
    apsis = NextLunarApsis(apsis);
  }
  const perigee = nearest[ApsisKind.Pericenter];
  const apogee = nearest[ApsisKind.Apocenter];
  if (!perigee || !apogee) {
    return false;
  }
  const km = GeoVector(Body.Moon, full, true).Length() * KM_PER_AU;
  return (apogee.dist_km - km) / (apogee.dist_km - perigee.dist_km) >= 0.9;
}
