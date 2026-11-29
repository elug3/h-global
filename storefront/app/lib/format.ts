// Dates are shown in Korea time on the server and in the browser alike, so the
// server-rendered HTML matches what the browser renders (buyers are in Korea).
const TZ = "Asia/Seoul";
const wonFmt = new Intl.NumberFormat("ko-KR");

/** 149000 → "₩149,000" */
export function won(n: number): string {
  return "₩" + wonFmt.format(n);
}

const dateTimeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: TZ,
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const dateFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "long", day: "numeric" });

/** "11월 8일 (일) 오후 8:00" */
export function dateTime(iso: string | null | undefined): string {
  return iso ? dateTimeFmt.format(new Date(iso)) : "";
}

/** "11월 8일" */
export function date(iso: string | null | undefined): string {
  return iso ? dateFmt.format(new Date(iso)) : "";
}

/** Korea's personal customs clearance code: P + 12 digits. */
export function validPCCC(s: string | undefined | null): boolean {
  return !!s && /^P\d{12}$/.test(s);
}

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** The day in Korea time, as YYYY-MM-DD (the format of the date filters). */
export function isoDay(d: Date | number = Date.now()): string {
  return dayFmt.format(d);
}

/** The day n-1 days before today in Korea time, so "the last n days" includes today. */
export function lastDays(n: number, now = Date.now()): string {
  return isoDay(now - (n - 1) * 86_400_000);
}

/** "2026-11-29" → "11.29"; with year: "2026.11.29" */
export function dotDay(day: string, withYear = false): string {
  const [y, m, d] = day.split("-");
  return withYear ? `${y}.${m}.${d}` : `${m}.${d}`;
}

/** An ISO time as "2026.11.29" in Korea time. */
export function dotDate(iso: string): string {
  return dotDay(isoDay(new Date(iso)), true);
}
