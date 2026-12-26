/**
 * Writes lib/cities.ts: the cities to search, and the coastline of the pin map.
 *
 * Run with `node scripts/build-cities.mjs <folder>` on a machine with tzdata
 * installed. The sources are downloaded into that folder once and stay out of
 * git: Natural Earth, which is in the public domain, and tz-lookup, which is CC0
 * and needs `npm install --prefix <folder> @photostructure/tz-lookup` first.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const SOURCE =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
const OUT = path.join(import.meta.dirname, "../lib/cities.ts");
const folder = path.resolve(process.argv[2] ?? ".");

async function source(name) {
  const file = path.join(folder, name);
  if (!existsSync(file)) {
    console.log(`downloading ${name}`);
    const response = await fetch(`${SOURCE}/${name}`);
    if (!response.ok) {
      throw new Error(`${name}: got ${response.status}`);
    }
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  const { features } = JSON.parse(await readFile(file, "utf-8"));
  return features;
}

/** Natural Earth leaves these without a code. */
const CODES = { Kosovo: "XK", "Northern Cyprus": "CY", Somaliland: "SO" };

/** Names that older browsers do not know yet, and would throw on, to one that
    keeps the same clock. */
const OLDER = {
  "America/Ciudad_Juarez": "America/Denver",
  "America/Coyhaique": "America/Punta_Arenas",
  "America/Nuuk": "America/Godthab",
  "Asia/Qostanay": "Asia/Almaty",
  "Europe/Kyiv": "Europe/Kiev",
  "Pacific/Kanton": "Pacific/Enderbury",
};

const degrees = (text, wholeDigits) => {
  const digits = text.slice(1);
  const whole = Number(digits.slice(0, wholeDigits));
  const minutes = Number(digits.slice(wholeDigits, wholeDigits + 2));
  return (text[0] === "-" ? -1 : 1) * (whole + minutes / 60);
};

/** The timezones each country really uses, from tzdata. */
const countryZones = new Map();
const zoneTab = await readFile("/usr/share/zoneinfo/zone.tab", "utf-8");
for (const line of zoneTab.split("\n")) {
  if (line && !line.startsWith("#")) {
    const [country, coordinates, zone] = line.split("\t");
    const { lat, lon } = /^(?<lat>[+-]\d+)(?<lon>[+-]\d+)$/u.exec(
      coordinates
    ).groups;
    const zones = countryZones.get(country) ?? [];
    zones.push({ lat: degrees(lat, 2), lon: degrees(lon, 3), zone });
    countryZones.set(country, zones);
  }
}

const lookup = createRequire(path.join(folder, "package.json"))(
  "@photostructure/tz-lookup"
);

/**
 * Natural Earth's own timezones put Prague on Chicago's clock, and the lookup by
 * position slips over some borders. Each is only believed when the zone belongs
 * to the city's country; failing both, take that country's nearest zone.
 */
function zoneOf(country, lat, lon, claimed) {
  const own = countryZones.get(country);
  if (!own) {
    // Kosovo is not in tzdata's list.
    return lookup(lat, lon);
  }
  const found = [lookup(lat, lon), claimed].find((zone) =>
    own.some((entry) => entry.zone === zone)
  );
  const away = (entry) =>
    Math.hypot(
      entry.lat - lat,
      (((entry.lon - lon + 540) % 360) - 180) * Math.cos((lat * Math.PI) / 180)
    );
  const zone =
    found ?? own.toSorted((one, other) => away(one) - away(other))[0].zone;
  return OLDER[zone] ?? zone;
}

const places = await source("ne_10m_populated_places.geojson");
const land = await source("ne_110m_land.geojson");

const clean = (text) => (text ?? "").replaceAll(/\s+/gu, " ").trim();
const cities = places
  .map(({ properties: p }) => {
    const country = CODES[p.ADM0NAME] ?? p.ISO_A2;
    const lat = Number(p.LATITUDE.toFixed(2));
    const lon = Number(p.LONGITUDE.toFixed(2));
    return {
      also: clean(p.NAMEALT).split(/[,|]/u).map(clean).filter(Boolean),
      country,
      lat,
      lon,
      name: clean(p.NAME),
      people: Math.max(0, Math.round((p.POP_MAX ?? 0) / 1000)),
      region: clean(p.ADM1NAME),
      zone: zoneOf(country, lat, lon, p.TIMEZONE),
    };
  })
  .toSorted((a, b) => b.people - a.people || (a.name < b.name ? -1 : 1));

const zones = [...new Set(cities.map((city) => city.zone))].toSorted();
const namesakes = new Map();
for (const { country, name } of cities) {
  const key = `${name}/${country}`;
  namesakes.set(key, (namesakes.get(key) ?? 0) + 1);
}
const rows = cities.map((city) =>
  [
    city.name,
    city.country,
    city.lat,
    city.lon,
    zones.indexOf(city.zone),
    city.people,
    namesakes.get(`${city.name}/${city.country}`) > 1 ? city.region : "",
    city.also.join(";"),
  ]
    .join("\t")
    .trimEnd()
);

/** One unit is one degree, from 180 W and 84 N. Half a degree is under a pixel. */
const half = (value) => Math.round(value * 2) / 2;
const coast = land
  .flatMap(({ geometry }) => geometry.coordinates)
  .filter((ring) => ring.some(([, lat]) => lat > -60))
  .map((ring) => {
    const points = ring.map(
      ([lon, lat]) => `${half(lon + 180)} ${half(84 - lat)}`
    );
    return `M${points.filter((point, i) => point !== points[i - 1]).join("L")}Z`;
  })
  .join("");

await writeFile(
  OUT,
  `// Generated by scripts/build-cities.mjs from Natural Earth, which is in the
// public domain. Do not edit by hand.

export const COAST =
  "${coast}";

export const CITY_ZONES =
  "${zones.join(" ")}";

/** Biggest first. Tab-separated: name, country, latitude, longitude, index into
    CITY_ZONES, thousands of people, region when two share a name, other names. */
export const CITY_ROWS = \`${rows.join("\n").replaceAll("`", "'")}\`;
`
);
console.log(`${cities.length} cities in ${zones.length} timezones`);
