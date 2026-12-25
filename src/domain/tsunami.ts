import type { RawTsunamiEvent } from "../types/p2pquake.js";
import type { TsunamiArea, TsunamiArrival, TsunamiGrade } from "../types/tsunami.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";

const GRADES: Readonly<Record<string, TsunamiGrade>> = {
  MajorWarning: "major",
  Warning: "warning",
  Watch: "watch"
};

const CONDITIONS: Readonly<Record<string, TsunamiArrival["condition"]>> = {
  ただちに津波来襲と予測: "immediate",
  津波到達中と推測: "arriving",
  "第１波の到達を確認": "observed"
};

const GRADE_RANKS: Readonly<Record<TsunamiGrade, number>> = { unknown: 0, watch: 1, warning: 2, major: 3 };

export function getGradeRank(grade: TsunamiGrade): number {
  return GRADE_RANKS[grade];
}

export function getHighestGrade(areas: readonly TsunamiArea[]): TsunamiGrade {
  return areas.reduce<TsunamiGrade>(
    (highest, { grade }) => (getGradeRank(grade) > getGradeRank(highest) ? grade : highest),
    "unknown"
  );
}

export function parseTsunamiAreas(raw: RawTsunamiEvent): TsunamiArea[] {
  return (raw.areas ?? []).map(({ name, grade, immediate, firstHeight, maxHeight }) => {
    const time = firstHeight?.arrivalTime ? parseP2PQuakeTimestamp(firstHeight.arrivalTime) : NaN;
    return {
      name,
      grade: GRADES[grade] ?? "unknown",
      arrival: {
        time: Number.isNaN(time) ? null : time,
        condition: CONDITIONS[firstHeight?.condition ?? ""] ?? (immediate ? "immediate" : null)
      },
      height: maxHeight?.description ?? null
    };
  });
}
