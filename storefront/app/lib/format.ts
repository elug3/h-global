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
