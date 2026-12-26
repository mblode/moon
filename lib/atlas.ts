import type { Place } from "./location.ts";

export interface City extends Place {
  /** Tells namesakes apart: "United Kingdom", or "Illinois, United States". */
  where: string;
  /** Thousands of people. */
  people: number;
  /** Everything it can be found by, without case or accents. */
  names: string[];
}

/** The map runs from 180 W, and from 84 N down to 60 S, one unit a degree. */
export const MAP_WIDTH = 360;
export const MAP_HEIGHT = 144;
const MAP_TOP = 84;

export const toMap = ({ lat, lon }: Pick<Place, "lat" | "lon">) => ({
  x: lon + 180,
  y: Math.min(MAP_HEIGHT, Math.max(0, MAP_TOP - lat)),
});

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/[ʻ’'.]/gu, "")
    .replaceAll("-", " ")
    .toLowerCase()
    .trim();

const RAD = Math.PI / 180;

export interface Atlas {
  coast: string;
  /** City lights: villages, towns, then big cities, as SVG paths. */
  lights: [string, string, string];
  search: (query: string) => City[];
  nearest: (x: number, y: number) => City;
}

/** Fetches and unpacks 7,000 cities, which are bigger than the rest of the
    page's code, so it waits until the map is first opened. */
export async function openAtlas(): Promise<Atlas> {
  const { CITY_ROWS, CITY_ZONES, COAST } = await import("./cities.ts");
  const zones = CITY_ZONES.split(" ");
  const countries = new Intl.DisplayNames(undefined, { type: "region" });
  const cities = CITY_ROWS.split("\n").map((row): City => {
    const [name, country, lat, lon, zone, people, region, also] =
      row.split("\t");
    const land = countries.of(country) ?? country;
    return {
      lat: Number(lat),
      lon: Number(lon),
      name,
      names: [name, ...(also?.split(";") ?? [])].map(fold),
      people: Number(people),
      tz: zones[Number(zone)],
      where: region ? `${region}, ${land}` : land,
    };
  });

  const lights: Atlas["lights"] = ["", "", ""];
  for (const city of cities) {
    if (city.lat < MAP_TOP - MAP_HEIGHT) {
      // Antarctic bases, which would line up along the bottom edge.
      continue;
    }
    const { x, y } = toMap(city);
    let size = 0;
    if (city.people >= 1000) {
      size = 2;
    } else if (city.people >= 150) {
      size = 1;
    }
    lights[size] += `M${x.toFixed(1)} ${y.toFixed(1)}h0`;
  }

  return {
    coast: COAST,
    lights,
    // A pixel of the map is over 100 km, so a finger cannot tell Sydney from its
    // suburbs. A bigger city reaches further, and wins what is near it.
    nearest: (x, y) => {
      const lat = MAP_TOP - y;
      const squash = Math.cos(lat * RAD);
      let [best] = cities;
      let least = Number.POSITIVE_INFINITY;
      for (const city of cities) {
        const across = ((city.lon - (x - 180) + 540) % 360) - 180;
        const away =
          Math.hypot(city.lat - lat, across * squash) -
          Math.log10(city.people + 1) * 0.6;
        if (away < least) {
          best = city;
          least = away;
        }
      }
      return best;
    },
    search: (query) => {
      const wanted = fold(query);
      if (!wanted) {
        return [];
      }
      // Biggest first already, so each group stays in a useful order.
      const starts: City[] = [];
      const otherwise: City[] = [];
      const within: City[] = [];
      const inCountry: City[] = [];
      for (const city of cities) {
        if (city.names[0].startsWith(wanted)) {
          starts.push(city);
        } else if (city.names.some((name) => name.startsWith(wanted))) {
          otherwise.push(city);
        } else if (city.names.some((name) => name.includes(` ${wanted}`))) {
          within.push(city);
        } else if (fold(city.where).startsWith(wanted)) {
          inCountry.push(city);
        }
      }
      return [...starts, ...otherwise, ...within, ...inCountry].slice(0, 30);
    },
  };
}
