export const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Tokyo"
});

const SCALE_VALUES: Readonly<Record<number, string>> = {
  10: "1",
  20: "2",
  30: "3",
  40: "4",
  45: "5弱",
  46: "5弱以上（推定）",
  50: "5強",
  55: "6弱",
  60: "6強",
  70: "7"
};

export function formatScaleValue(scale: number | null): string {
  return (scale === null ? undefined : SCALE_VALUES[scale]) ?? "不明";
}

export function formatScaleLabel(scale: number | null): string {
  const value = formatScaleValue(scale);
  return value === "不明" ? value : `震度${value}`;
}
