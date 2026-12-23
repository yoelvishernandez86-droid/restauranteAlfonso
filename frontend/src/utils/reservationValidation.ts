/** Implementación propia del frontend cubierta por esta documentación. */

import { DEFAULT_RESTAURANT_CONFIGURATION } from "../services/reservationConfig.ts";
import type { RestaurantConfiguration } from "../services/reservationConfig.ts";

/**
 * Describe el tipo o contrato ParsedReservationTime utilizado por el frontend.
 */
export type ParsedReservationTime =
  | { valid: true; minuteOfDay: number }
  | { valid: false };

/**
 * Ejecuta la lógica de parseReservationTime en el flujo del frontend.
 */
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

/**
 * Ejecuta la lógica de isValidReservationDateKey en el flujo del frontend.
 */
export function isValidReservationDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

/**
 * Ejecuta la lógica de isValidGuestCount en el flujo del frontend.
 */
export function isValidGuestCount(
  value: unknown,
  configuration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= configuration.maxGuests
  );
}

/**
 * Ejecuta la lógica de getEffectiveLatestStart en el flujo del frontend.
 */
export function getEffectiveLatestStart(
  configuration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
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

/**
 * Ejecuta la lógica de getEffectiveLatestStartTime en el flujo del frontend.
 */
export function getEffectiveLatestStartTime(
  configuration?: RestaurantConfiguration["reservation"],
): string | null {
  const minuteOfDay = getEffectiveLatestStart(configuration);
  if (minuteOfDay === null) return null;
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, "0")}:${String(
    minuteOfDay % 60,
  ).padStart(2, "0")}`;
}

/**
 * Ejecuta la lógica de isValidReservationTimeValue en el flujo del frontend.
 */
export function isValidReservationTimeValue(
  value: unknown,
  reservationConfiguration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
): boolean {
  const parsed = parseReservationTime(value);
  if (!parsed.valid) return false;

  const configuration = reservationConfiguration;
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
