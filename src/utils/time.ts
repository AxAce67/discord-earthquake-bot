/** P2PQuake の "2026/03/09 21:00:00" 形式 (JST) を epoch ミリ秒に変換する。 */
export function parseP2PQuakeTimestamp(value: string): number {
  const normalized = value.replace(/\//g, "-").replace(" ", "T");
  const withTimezone = normalized.includes("+09:00") ? normalized : `${normalized}+09:00`;
  return new Date(withTimezone).getTime();
}
