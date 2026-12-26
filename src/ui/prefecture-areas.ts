import { PREFECTURES } from "../domain/prefectures.js";
import { SEISMIC_AREAS, type SeismicArea } from "../domain/seismic-areas.js";

/** In degrees from the main area of a prefecture. The Izu Islands start close to Tokyo. */
const getIslandDistance = (prefecture: string): number => (prefecture === "東京" ? 0.9 : 1.6);

const getSize = ({ rings: [ring = []] }: SeismicArea): number => {
  let doubled = 0;
  for (let index = 0; index < ring.length; index += 2) {
    const next = (index + 2) % ring.length;
    doubled += (ring[index] ?? 0) * (ring[next + 1] ?? 0) - (ring[next] ?? 0) * (ring[index + 1] ?? 0);
  }
  return Math.abs(doubled) / 2;
};

/** The largest area of each prefecture, and the others without its remote islands. */
export const PREFECTURE_AREAS = new Map(
  PREFECTURES.map((prefecture, index) => {
    const areas = SEISMIC_AREAS.filter((area) => area.prefecture === index + 1).sort((a, b) => getSize(b) - getSize(a));
    const center = areas[0]?.label ?? [0, 0];
    const isNear = ({ label }: SeismicArea) => Math.hypot(label[0] - center[0], label[1] - center[1]) < getIslandDistance(prefecture);
    return [prefecture, prefecture === "北海道" ? areas : areas.filter(isNear)] as const;
  })
);
