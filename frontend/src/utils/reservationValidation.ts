import { RESERVATION_CONFIG } from "../services/reservationConfig.ts";
import type { RestaurantConfiguration } from "../services/reservationConfig.ts";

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

export function getEffectiveLatestStart(
  configuration: RestaurantConfiguration["reservation"] =
    {
      timeZone: RESERVATION_CONFIG.timeZone,
      openingTime: RESERVATION_CONFIG.openingTime,
      closingTime: RESERVATION_CONFIG.closingTime,
      latestStartTime: RESERVATION_CONFIG.latestStartTime,
      slotMinutes: RESERVATION_CONFIG.slotMinutes,
      durationMinutes: RESERVATION_CONFIG.durationMinutes,
      maxReservationsPerSlot: RESERVATION_CONFIG.maxReservationsPerSlot,
      maxGuests: RESERVATION_CONFIG.maxGuests,
      totalChairs: RESERVATION_CONFIG.totalChairs,
      allowIndoorHeadSeatsAsLastResort:
        RESERVATION_CONFIG.allowIndoorHeadSeatsAsLastResort,
    },
): number | null {
  const opening = parseReservationTime(configuration.openingTime);
  const configuredLatest = parseReservationTime(configuration.latestStartTime);
  const closing = parseReservationTime(configuration.closingTime);
  if (
    !opening.valid ||
    !configuredLatest.valid ||
    !closing.valid ||
    !Number.isInteger(configuration.slotMinutes) ||
    configuration.slotMinutes <= 0 ||
    !Number.isInteger(configuration.durationMinutes) ||
    configuration.durationMinutes <= 0
  ) {
    return null;
  }

  const physicalLimit = closing.minuteOfDay - configuration.durationMinutes;
  let effective = Math.min(configuredLatest.minuteOfDay, physicalLimit);
  if (effective < opening.minuteOfDay) return null;
  effective -=
    (effective - opening.minuteOfDay) % configuration.slotMinutes;
  return effective;
}

export function getEffectiveLatestStartTime(
  configuration?: RestaurantConfiguration["reservation"],
): string | null {
  const minuteOfDay = getEffectiveLatestStart(configuration);
  if (minuteOfDay === null) return null;
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, "0")}:${String(
    minuteOfDay % 60,
  ).padStart(2, "0")}`;
}

export function isValidReservationTimeValue(
  value: unknown,
  reservationConfiguration?: RestaurantConfiguration["reservation"],
): boolean {
  const parsed = parseReservationTime(value);
  if (!parsed.valid) return false;

  const configuration =
    reservationConfiguration ??
    {
      timeZone: RESERVATION_CONFIG.timeZone,
      openingTime: RESERVATION_CONFIG.openingTime,
      closingTime: RESERVATION_CONFIG.closingTime,
      latestStartTime: RESERVATION_CONFIG.latestStartTime,
      slotMinutes: RESERVATION_CONFIG.slotMinutes,
      durationMinutes: RESERVATION_CONFIG.durationMinutes,
      maxReservationsPerSlot: RESERVATION_CONFIG.maxReservationsPerSlot,
      maxGuests: RESERVATION_CONFIG.maxGuests,
      totalChairs: RESERVATION_CONFIG.totalChairs,
      allowIndoorHeadSeatsAsLastResort:
        RESERVATION_CONFIG.allowIndoorHeadSeatsAsLastResort,
    };
  const opening = parseReservationTime(configuration.openingTime);
  const latest = getEffectiveLatestStart(configuration);
  if (!opening.valid || latest === null) return false;

  return (
    parsed.minuteOfDay >= opening.minuteOfDay &&
    parsed.minuteOfDay <= latest &&
    (parsed.minuteOfDay - opening.minuteOfDay) %
      configuration.slotMinutes ===
      0
  );
}
