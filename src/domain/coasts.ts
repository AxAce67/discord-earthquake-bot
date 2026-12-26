import { readAsset } from "../utils/package-root.js";

/** Coastline of a JMA tsunami forecast area, as flat longitude and latitude pairs. */
export interface Coast {
  name: string;
  lines: number[][];
}

export const COASTS = new Map(readAsset<Coast[]>("coasts.json").map((coast) => [coast.name, coast]));
