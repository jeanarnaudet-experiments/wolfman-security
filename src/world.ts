// World: which countries this computer talked to on a day, on a map and as a list.

import type { HistoryEntry } from "./api";
import { countryName } from "./countries";
import { historyItem, type HistoryItem } from "./history";
import { WORLD_PATHS } from "./worldmap";

export interface CountryUsage {
  cc: string;
  name: string;
  /** Connections in all (each history line counts its repeats). */
  connections: number;
  /** History lines that went there, newest first. */
  items: HistoryItem[];
  /** Program names, most connections first. */
  programs: string[];
  /** Lines to a known bad server. */
  bad: number;
  last: number;
}

/** Groups a day's internet connections by country. Lines without a known country are left out. */
export function byCountry(entries: HistoryEntry[]): CountryUsage[] {
  const map = new Map<string, CountryUsage>();
  const perProgram = new Map<string, Map<string, number>>();
  for (const e of entries) {
    if (e.scope !== "internet" || !e.country) continue;
    const it = historyItem(e);
    const c = map.get(e.country) ?? { cc: e.country, name: countryName(e.country), connections: 0, items: [], programs: [], bad: 0, last: 0 };
    c.connections += e.count;
    c.items.push(it);
    if (e.bad) c.bad++;
    c.last = Math.max(c.last, e.last);
    map.set(e.country, c);
    const pp = perProgram.get(e.country) ?? new Map<string, number>();
    pp.set(it.program.name, (pp.get(it.program.name) ?? 0) + e.count);
    perProgram.set(e.country, pp);
  }
  const out = [...map.values()];
  for (const c of out) {
    c.items.sort((a, b) => b.entry.last - a.entry.last);
    c.programs = [...(perProgram.get(c.cc) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  }
  return out.sort((a, b) => b.bad - a.bad || b.connections - a.connections || a.name.localeCompare(b.name));
}

/** How many internet lines had no country (lists not downloaded yet, or unknown addresses). */
export function withoutCountry(entries: HistoryEntry[]): number {
  return entries.filter((e) => e.scope === "internet" && !e.country).length;
}

/** Small countries that are too small for the map's outlines: drawn as dots (longitude, latitude). */
const DOTS: Record<string, [number, number]> = {
  SG: [103.8, 1.35], HK: [114.17, 22.3], MO: [113.55, 22.2], LU: [6.13, 49.6], MT: [14.4, 35.9], MC: [7.42, 43.74], LI: [9.55, 47.16],
  AD: [1.52, 42.5], SM: [12.45, 43.94], BH: [50.55, 26.07], MU: [57.55, -20.3], SC: [55.45, -4.6], MV: [73.5, 3.2], BB: [-59.55, 13.1],
  BM: [-64.75, 32.3], KY: [-81.25, 19.3], VG: [-64.6, 18.42], GI: [-5.35, 36.14], JE: [-2.13, 49.21], GG: [-2.58, 49.45], IM: [-4.55, 54.23],
};
const project = (lon: number, lat: number): [number, number] => [((lon + 180) / 360) * 1000, ((90 - lat) / 180) * 500];

/**
 * The world map as SVG: countries talked to are filled with the accent colour (stronger with more
 * connections), ones with a known bad server in red, and the selected one outlined.
 */
export function worldMap(countries: CountryUsage[], selected: string | null): string {
  const by = new Map(countries.map((c) => [c.cc, c]));
  const max = Math.max(1, ...countries.map((c) => c.connections));
  const paths = Object.entries(WORLD_PATHS)
    .map(([cc, d]) => {
      const c = by.get(cc);
      if (!c) return `<path class="wm-land" d="${d}"><title>${countryName(cc)}</title></path>`;
      const strength = 0.35 + 0.65 * (Math.log(1 + c.connections) / Math.log(1 + max));
      const cls = `wm-land wm-hit${c.bad ? " wm-bad" : ""}${cc === selected ? " wm-sel" : ""}`;
      return `<path class="${cls}" data-cc="${cc}" style="fill-opacity:${strength.toFixed(2)}" d="${d}"><title>${c.name}: ${c.connections} connection${c.connections === 1 ? "" : "s"}</title></path>`;
    })
    .join("");
  const dots = countries
    .filter((c) => !WORLD_PATHS[c.cc] && DOTS[c.cc])
    .map((c) => {
      const [x, y] = project(...DOTS[c.cc]);
      return `<circle class="wm-dot${c.bad ? " wm-bad" : ""}${c.cc === selected ? " wm-sel" : ""}" data-cc="${c.cc}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"><title>${c.name}: ${c.connections} connection${c.connections === 1 ? "" : "s"}</title></circle>`;
    })
    .join("");
  // the selected country goes last, so its outline isn't hidden under its neighbours
  const sel = selected && WORLD_PATHS[selected] ? `<path class="wm-outline" d="${WORLD_PATHS[selected]}"/>` : "";
  return `<svg class="world-map" viewBox="0 20 1000 420" role="img" aria-label="World map">${paths}${sel}${dots}</svg>`;
}
