export function parseP2PQuakeTimestamp(value: string): number {
  const normalized = value.replace(/\//g, "-").replace(" ", "T");
  const withTimezone = normalized.includes("+09:00") ? normalized : `${normalized}+09:00`;
  return new Date(withTimezone).getTime();
}
