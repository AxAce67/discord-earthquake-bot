import { COASTS } from "../domain/coasts.js";
import { getGradeRank, getHighestGrade } from "../domain/tsunami.js";
import type { Language } from "../types/quake.js";
import type { TsunamiArea, TsunamiEvent, TsunamiGrade } from "../types/tsunami.js";
import {
  MUTED,
  PANEL,
  PANEL_INNER,
  composeImage,
  createProjection,
  drawLand,
  drawPath,
  fitName,
  renderPng,
  text,
  type Point
} from "./map-canvas.js";
import { getTexts, type Texts } from "./texts/index.js";

const MARGIN = 45;
const MIN_SPAN = 4;
const GRADES = ["watch", "warning", "major"] as const;

/** Follows the JMA palette. */
const STYLES: Readonly<Record<TsunamiGrade, { fill: string; text: string }>> = {
  major: { fill: "#c800ff", text: "#ffffff" },
  warning: { fill: "#ff2800", text: "#ffffff" },
  watch: { fill: "#faf500", text: "#111111" },
  unknown: { fill: "#4dabf7", text: "#111111" }
};

/** Orders heights such as "１０ｍ超", "３ｍ", "巨大" and "高い". */
function getHeightRank(height: string): number {
  const value = height.normalize("NFKC");
  if (value === "巨大") {
    return 100;
  }
  return value === "高い" ? 3 : (Number.parseFloat(value) || 0) + (value.endsWith("超") ? 0.5 : 0);
}

function findHighest(areas: readonly TsunamiArea[]): string | null {
  const heights = areas.flatMap(({ height }) => (height ? [height] : []));
  return heights.sort((a, b) => getHeightRank(b) - getHeightRank(a))[0] ?? null;
}

function drawMap(areas: readonly TsunamiArea[]): string | null {
  const coasts = areas
    .flatMap(({ name, grade }) => {
      const coast = COASTS.get(name);
      return coast ? [{ grade, lines: coast.lines }] : [];
    })
    .sort((a, b) => getGradeRank(a.grade) - getGradeRank(b.grade));
  const points: Point[] = coasts.flatMap(({ lines }) =>
    lines.flatMap((line) =>
      Array.from({ length: line.length / 2 }, (_, index) => [line[index * 2] ?? 0, line[index * 2 + 1] ?? 0] as const)
    )
  );
  if (points.length === 0) {
    return null;
  }

  const projection = createProjection(points, MARGIN, MIN_SPAN);
  const paths = coasts.map(({ grade, lines }) => ({ path: drawPath(projection, lines, false), grade }));
  const stroke = (path: string, color: string, width: number): string =>
    `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  return (
    drawLand(projection) +
    paths.map(({ path, grade }) => stroke(path, STYLES[grade].fill, grade === "watch" ? 7 : 10)).join("")
  );
}

function drawPanel(texts: Texts, { areas, issuedAt }: TsunamiEvent): string {
  const { grades } = texts.tsunami;
  const { map } = texts;
  const highest = getHighestGrade(areas);
  const style = STYLES[highest];
  const name = fitName(grades[highest], PANEL_INNER - 36, 58, 42);
  const height = findHighest(areas);
  const action = map.actions[highest];
  const counts = [...GRADES].reverse().flatMap((grade) => {
    const count = areas.filter((area) => area.grade === grade).length;
    return count > 0 ? [{ grade, count }] : [];
  });

  return [
    `<rect x="32" y="32" width="${PANEL_INNER}" height="206" rx="18" fill="${style.fill}"/>`,
    ...name.lines.map((line, index) =>
      text(PANEL / 2, (name.lines.length > 1 ? 92 : 125) + index * 52, name.size, line, {
        fill: style.text,
        bold: true,
        middle: true
      })
    ),
    ...(action
      ? [text(PANEL / 2, 204, fitName(action, PANEL_INNER - 36, 30, 10).size, action, { fill: style.text, bold: true, middle: true })]
      : []),
    text(32, 286, 21, map.height, { fill: MUTED }),
    text(32, 336, 44, height ? texts.tsunami.height(height) : texts.unknown, { bold: true }),
    text(32, 386, 21, map.issued, { fill: MUTED }),
    text(32, 424, 29, map.moment(issuedAt, true), { bold: true }),
    ...counts.flatMap(({ grade, count }, index) => {
      const y = 488 + index * 42;
      const label = map.areaCount(grades[grade], count);
      return [
        `<rect x="32" y="${y - 21}" width="24" height="24" rx="5" fill="${STYLES[grade].fill}"/>`,
        text(68, y, fitName(label, PANEL_INNER - 36, 24, 10).size, label, { bold: true })
      ];
    }),
    text(32, 641, 17, map.credit, { fill: MUTED })
  ].join("");
}

export function buildTsunamiMapSvg(tsunami: TsunamiEvent, language: Language): string | null {
  const map = drawMap(tsunami.areas);
  if (!map) {
    return null;
  }
  const texts = getTexts(language);
  const highest = getHighestGrade(tsunami.areas);
  return composeImage({
    map,
    panel: drawPanel(texts, tsunami),
    legend: {
      title: texts.map.coastLegend,
      items: GRADES.map((grade) => ({ label: texts.tsunami.grades[grade], ...STYLES[grade], isCurrent: grade === highest }))
    }
  });
}

/** Returns null when none of the areas has a known coastline. */
export async function renderTsunamiMap(tsunami: TsunamiEvent, language: Language): Promise<Buffer | null> {
  const svg = buildTsunamiMapSvg(tsunami, language);
  return svg ? renderPng(svg) : null;
}
