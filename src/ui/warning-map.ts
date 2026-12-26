import { SEISMIC_AREAS } from "../domain/seismic-areas.js";
import type { Language, QuakeEvent } from "../types/quake.js";
import {
  MUTED,
  PANEL,
  PANEL_INNER,
  composeImage,
  createProjection,
  drawLand,
  drawOrigin,
  fitName,
  text,
  type Point
} from "./map-canvas.js";
import { getTexts } from "./texts/index.js";

const MARGIN = 75;
const MIN_SPAN = 3.6;
const MAX_SPAN = 17;
const REMOTE_AREA = "小笠原";
const WARNED = { fill: "#ff2800", text: "#ffffff" };

/** Shows where strong shaking is expected, but not how strong: predictions must not be shown to the public. */
export function buildWarningMapSvg({ eew, occurredAt }: QuakeEvent, language: Language): string | null {
  const names = new Set(eew?.areas.map(({ name }) => name));
  const areas = SEISMIC_AREAS.filter(({ name }) => names.has(name));
  // Framing islands 1,000 km away would shrink every other area.
  const nearby = areas.filter(({ name }) => name !== REMOTE_AREA);
  const warned = (nearby.length > 0 ? nearby : areas).map(({ label }) => label);
  if (!eew || warned.length === 0) {
    return null;
  }

  const { warning, map, place } = getTexts(language);
  const origin: Point | null = eew.latitude !== null && eew.longitude !== null ? [eew.longitude, eew.latitude] : null;
  const isOriginNear =
    origin !== null &&
    warned.every(
      ([longitude, latitude]) =>
        Math.abs(longitude - origin[0]) <= MAX_SPAN && Math.abs(latitude - origin[1]) <= MAX_SPAN
    );
  const projection = createProjection(isOriginNear ? [...warned, origin] : warned, MARGIN, MIN_SPAN);
  const title = fitName(map.warningTitle, PANEL_INNER - 36, 44, 34);
  const name = fitName(eew.hypocenterName ? place(eew.hypocenterName) : map.unknownOrigin, PANEL_INNER);

  return composeImage({
    map:
      drawLand(projection, (area) => (names.has(area) ? WARNED.fill : undefined)) +
      (isOriginNear ? drawOrigin({ x: projection.x(origin[0]), y: projection.y(origin[1]) }) : ""),
    panel: [
      `<rect x="32" y="32" width="${PANEL_INNER}" height="250" rx="18" fill="${WARNED.fill}"/>`,
      ...title.lines.map((line, index) =>
        text(PANEL / 2, (title.lines.length > 1 ? 88 : 110) + index * 46, title.size, line, { bold: true, middle: true })
      ),
      ...map.warningActions.map((line, index) =>
        text(PANEL / 2, 198 + index * 44, fitName(line, PANEL_INNER - 36, 32, 10).size, line, { bold: true, middle: true })
      ),
      text(32, 338, 21, warning.hypocenter, { fill: MUTED }),
      ...name.lines.map((line, index) =>
        text(32, (name.lines.length > 1 ? 372 : 384) + index * 33, name.size, line, { bold: true })
      ),
      text(32, 456, 21, map.estimatedTime, { fill: MUTED }),
      text(32, 495, 29, map.moment(occurredAt), { bold: true }),
      ...(eew.serial ? [text(32, 556, 21, map.serial(eew.serial), { fill: MUTED })] : []),
      text(32, 641, 17, map.credit, { fill: MUTED })
    ].join(""),
    legend: { title: map.warningLegend, items: [{ label: warning.areas, ...WARNED, isCurrent: false }] }
  });
}
