import { readFileSync } from "node:fs";
import { findPackageRoot } from "../utils/package-root.js";

export interface SeismicArea {
  name: string;
  /** JIS code of the prefecture. */
  prefecture: number | null;
  /** Longitude and latitude of a point well inside the area. */
  label: [number, number];
  /** Flat longitude and latitude pairs, including holes. */
  rings: number[][];
}

const readAsset = <T>(name: string): T => JSON.parse(readFileSync(`${findPackageRoot()}/assets/${name}`, "utf8")) as T;

export const SEISMIC_AREAS = readAsset<SeismicArea[]>("map.json");

const areaByPointName = new Map(
  Object.entries(readAsset<Record<string, string[]>>("stations.json")).flatMap(([area, stations]) =>
    stations.map((station) => [station, area] as const)
  )
);
for (const { name } of SEISMIC_AREAS) {
  areaByPointName.set(name, name);
}

const getMunicipality = (station: string): string | undefined => /^.+?[市区町村]/.exec(station)?.[0];

/** Stations move and get renamed, so unknown ones fall back to their municipality. */
const areaByMunicipality = new Map<string, string | null>();
for (const [station, area] of areaByPointName) {
  const municipality = getMunicipality(station);
  if (municipality) {
    const known = areaByMunicipality.get(municipality);
    areaByMunicipality.set(municipality, known === undefined || known === area ? area : null);
  }
}

function findArea(pointName: string): string | undefined {
  const name = pointName.replace(/[＊*]$/, "");
  return areaByPointName.get(name) ?? areaByMunicipality.get(getMunicipality(name) ?? "") ?? undefined;
}

/** Highest intensity per JMA seismic area, from either area names or station names. */
export function summarizeAreaIntensities(points: { addr?: string; scale: number }[]): Record<string, number> {
  const highest: Record<string, number> = {};
  for (const { addr, scale } of points) {
    const area = addr ? findArea(addr) : undefined;
    if (area && scale > (highest[area] ?? 0)) {
      highest[area] = scale;
    }
  }
  // A fixed order keeps equal results identical.
  return Object.fromEntries(
    SEISMIC_AREAS.filter(({ name }) => highest[name] !== undefined).map(({ name }) => [name, highest[name] as number])
  );
}
