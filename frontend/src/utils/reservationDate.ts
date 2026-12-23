import { DEFAULT_RESTAURANT_CONFIGURATION } from "../services/reservationConfig.ts";
import { isValidReservationDateKey } from "./reservationValidation.ts";

export { isValidReservationDateKey };

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function getDateTimeParts(
  date: Date,
  timeZone: string,
): DateTimeParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);

  return {
    year: getPart("year"),
    month: getPart("month"),
    day: getPart("day"),
    hour: getPart("hour"),
    minute: getPart("minute"),
  };
}

export function getCanaryDateKey(
  reference = new Date(),
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): string {
  const { year, month, day } = getDateTimeParts(reference, timeZone);
  return formatDateKey(year, month, day);
}

export function getCanaryMinuteOfDay(
  reference = new Date(),
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): number {
  const { hour, minute } = getDateTimeParts(reference, timeZone);
  return hour * 60 + minute;
}

export function getZonedDateTimeTimestamp(
  dateKey: string,
  time: string,
  timeZone: string,
): number | null {
  if (
    !isValidReservationDateKey(dateKey) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
  ) {
    return null;
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  let timestamp = Date.UTC(year, month - 1, day, hour, minute);

  for (let iteration = 0; iteration < 3; iteration += 1) {
    const actual = getDateTimeParts(new Date(timestamp), timeZone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
    );
    const requestedAsUtc = Date.UTC(year, month - 1, day, hour, minute);
    const correction = requestedAsUtc - actualAsUtc;
    if (correction === 0) return timestamp;
    timestamp += correction;
  }

  return null;
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addCalendarDays(dateKey: string, days: number): string {
  if (!isValidReservationDateKey(dateKey)) {
    throw new RangeError(`Fecha de reserva no válida: ${dateKey}`);
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));

  return formatDateKey(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

export function addCalendarMonths(
  year: number,
  month: number,
  offset: number,
): { year: number; month: number } {
  const date = new Date(Date.UTC(year, month + offset, 1));

  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

export function isDateBeforeToday(
  dateKey: string,
  today = getCanaryDateKey(),
): boolean {
  if (!isValidReservationDateKey(dateKey) || !isValidReservationDateKey(today)) {
    return false;
  }
  return dateKey < today;
}

export function getDateDifferenceInDays(start: string, end: string): number {
  const [startYear, startMonth, startDay] = start.split("-").map(Number);
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  const startTime = Date.UTC(startYear, startMonth - 1, startDay);
  const endTime = Date.UTC(endYear, endMonth - 1, endDay);

  return Math.round((endTime - startTime) / 86_400_000);
}

export function formatReservationDate(
  dateKey: string,
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));

  return new Intl.DateTimeFormat("es-ES", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}
