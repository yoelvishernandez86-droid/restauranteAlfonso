import { RESERVATION_CONFIG } from "../services/reservationConfig.ts";

export type ParsedReservationTime =
  | { valid: true; minuteOfDay: number }
  | { valid: false };

export function parseReservationTime(value: unknown): ParsedReservationTime {
  if (typeof value !== "string") return { valid: false };
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    return { valid: false };
  }

  const [hourText, minuteText] = value.split(":");
  const minuteOfDay =
    Number(hourText) * 60 + Number(minuteText);

  return { valid: true, minuteOfDay };
}

export function isValidReservationDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

export function isValidGuestCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= RESERVATION_CONFIG.maxGuests
  );
}

export function isValidReservationTimeValue(value: unknown): boolean {
  const parsed = parseReservationTime(value);
  if (!parsed.valid) return false;

  const opening = parseReservationTime(RESERVATION_CONFIG.openingTime);
  const latest = parseReservationTime(RESERVATION_CONFIG.latestStartTime);
  if (!opening.valid || !latest.valid) return false;

  return (
    parsed.minuteOfDay >= opening.minuteOfDay &&
    parsed.minuteOfDay <= latest.minuteOfDay &&
    (parsed.minuteOfDay - opening.minuteOfDay) %
      RESERVATION_CONFIG.slotMinutes ===
      0
  );
}
