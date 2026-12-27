/** Calendario y presentación civil. No calcula disponibilidad, antelación ni asignaciones. */
export function createUtcCalendarDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}
export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export function isCivilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = createUtcCalendarDate(year, month - 1, day);
  return year >= 1 && year <= 9999 && formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()) === value;
}
export function addCalendarDays(key: string, days: number): string | null {
  if (!isCivilDate(key)) return null;
  const [year, month, day] = key.split("-").map(Number);
  const date = createUtcCalendarDate(year, month - 1, day + days);
  const result = formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  return isCivilDate(result) ? result : null;
}
export function addCalendarMonths(year: number, month: number, offset: number) {
  const date = createUtcCalendarDate(year, month + offset, 1);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}
export function formatReservationDate(key: string, timeZone: string): string {
  new Intl.DateTimeFormat("es-ES", { timeZone });
  const [year, month, day] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(createUtcCalendarDate(year, month - 1, day));
}
export function serverDateKey(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(instant));
  const part = (name: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === name)?.value);
  return formatDateKey(part("year"), part("month"), part("day"));
}
