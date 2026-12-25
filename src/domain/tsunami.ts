import type { RawTsunamiEvent } from "../types/p2pquake.js";
import type { TsunamiArea, TsunamiEvent, TsunamiGrade } from "../types/tsunami.js";

const GRADES: Readonly<Record<string, TsunamiGrade>> = {
  MajorWarning: "major",
  Warning: "warning",
  Watch: "watch"
};

const GRADE_RANKS: Readonly<Record<TsunamiGrade, number>> = { unknown: 0, watch: 1, warning: 2, major: 3 };

export function getGradeRank(grade: TsunamiGrade): number {
  return GRADE_RANKS[grade];
}

export function getHighestGrade(tsunami: TsunamiEvent): TsunamiGrade {
  return tsunami.areas.reduce<TsunamiGrade>(
    (highest, { grade }) => (getGradeRank(grade) > getGradeRank(highest) ? grade : highest),
    "unknown"
  );
}

export function parseTsunamiAreas(raw: RawTsunamiEvent): TsunamiArea[] {
  return (raw.areas ?? []).map(({ name, grade, immediate, firstHeight, maxHeight }) => ({
    name,
    grade: GRADES[grade] ?? "unknown",
    arrival:
      firstHeight?.condition ??
      formatArrival(firstHeight?.arrivalTime) ??
      (immediate ? "ただちに津波来襲と予測" : null),
    height: maxHeight?.description ?? null
  }));
}

function formatArrival(value: string | undefined): string | null {
  const match = /^\d{4}\/\d{2}\/(\d{2}) (\d{2}:\d{2})/.exec(value ?? "");
  return match ? `${Number(match[1])}日 ${match[2]}頃` : null;
}
