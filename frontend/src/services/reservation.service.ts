import { getMockReservations } from "../mocks/reservations.ts";
import {
  RESERVATION_CONFIG,
  RESTAURANT_TABLES,
} from "./reservationConfig.ts";
import type {
  AvailabilityOptions,
  MockReservation,
  ReservationConfirmation,
  ReservationDraft,
  ReservationZone,
  TableAvailability,
  TablePreference,
  TimeSlotAvailability,
} from "../types/reservation.type";
import {
  getCanaryDateKey,
  getCanaryMinuteOfDay,
  isDateBeforeToday,
} from "../utils/reservationDate.ts";

type TableAssignment = {
  zone: ReservationZone;
  tableIds: number[];
};

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    throw new RangeError(`Hora de reserva no válida: ${time}`);
  }

  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;
}

function getRequiredTableCount(guestCount: number): number {
  if (
    !Number.isInteger(guestCount) ||
    guestCount < 1 ||
    guestCount > RESERVATION_CONFIG.maxGuests
  ) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }

  if (guestCount <= RESERVATION_CONFIG.maxSingleTableGuests) return 1;
  return Math.max(2, Math.ceil((guestCount - 2) / 2));
}

export function getTableCapacity(tableCount: number): number {
  if (
    !Number.isInteger(tableCount) ||
    tableCount < 1 ||
    tableCount > RESERVATION_CONFIG.tablesPerZone
  ) {
    throw new RangeError("El número de mesas debe estar entre 1 y 10.");
  }

  return tableCount === 1 ? 3 : 2 * tableCount + 2;
}

function getBookings(
  date: string,
  { reference = new Date(), reservations }: AvailabilityOptions,
): readonly MockReservation[] {
  return reservations ?? getMockReservations(date, reference);
}

function hasTimePassed(date: string, time: string, reference: Date): boolean {
  const today = getCanaryDateKey(reference);
  return (
    isDateBeforeToday(date, today) ||
    (date === today && toMinutes(time) <= getCanaryMinuteOfDay(reference))
  );
}

function overlaps(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
): boolean {
  return firstStart < secondEnd && secondStart < firstEnd;
}

function getReservationInterval(reservation: MockReservation) {
  const start = toMinutes(reservation.startTime);
  return { start, end: start + RESERVATION_CONFIG.durationMinutes };
}

function isGloballyAvailable(
  date: string,
  time: string,
  guestCount: number,
  reservations: readonly MockReservation[],
): boolean {
  const candidateStart = toMinutes(time);
  const candidateEnd = candidateStart + RESERVATION_CONFIG.durationMinutes;

  for (
    let slotStart = candidateStart;
    slotStart < candidateEnd;
    slotStart += RESERVATION_CONFIG.slotMinutes
  ) {
    const slotEnd = slotStart + RESERVATION_CONFIG.slotMinutes;
    const activeReservations = reservations.filter((reservation) => {
      if (reservation.date !== date) return false;
      const interval = getReservationInterval(reservation);
      return overlaps(slotStart, slotEnd, interval.start, interval.end);
    });

    if (
      activeReservations.length >=
        RESERVATION_CONFIG.maxReservationsPerSlot ||
      activeReservations.reduce(
        (total, reservation) => total + reservation.guestCount,
        guestCount,
      ) > RESERVATION_CONFIG.totalChairs
    ) {
      return false;
    }
  }

  return true;
}

function getAvailableTableAssignment(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  reservations: readonly MockReservation[],
  reference: Date,
): TableAssignment | null {
  if (hasTimePassed(date, time, reference)) return null;
  if (!isGloballyAvailable(date, time, guestCount, reservations)) return null;

  const requiredTables = getRequiredTableCount(guestCount);
  const start = toMinutes(time);
  const end = start + RESERVATION_CONFIG.durationMinutes;

  const isTableFree = (tableId: number) =>
    reservations.every((reservation) => {
      if (!reservation.date || reservation.date !== date) return true;
      if (!reservation.tableIds.includes(tableId)) return true;

      const interval = getReservationInterval(reservation);
      return !overlaps(start, end, interval.start, interval.end);
    });

  const candidateZones: ReservationZone[] =
    preference.kind === "specific"
      ? [
          RESTAURANT_TABLES.find((table) => table.id === preference.tableId)
            ?.zone ?? "interior",
        ]
      : ["interior", "terraza"];

  for (const zone of candidateZones) {
    const freeTables = RESTAURANT_TABLES.filter(
      (table) => table.zone === zone && isTableFree(table.id),
    );

    if (preference.kind === "specific") {
      const selectedTable = freeTables.find(
        (table) => table.id === preference.tableId,
      );
      if (!selectedTable) continue;

      freeTables.sort((first, second) =>
        first.id === selectedTable.id
          ? -1
          : second.id === selectedTable.id
            ? 1
            : first.id - second.id,
      );
    }

    if (freeTables.length < requiredTables) continue;
    const tableIds = freeTables
      .slice(0, requiredTables)
      .map((table) => table.id);

    if (guestCount <= getTableCapacity(tableIds.length)) {
      return { zone, tableIds };
    }
  }

  return null;
}

export function getAvailableTables(
  date: string,
  time: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TableAvailability[] {
  const reference = options.reference ?? new Date();
  const reservations = getBookings(date, options);

  return RESTAURANT_TABLES.map((table) => ({
    ...table,
    available:
      getAvailableTableAssignment(
        date,
        time,
        guestCount,
        { kind: "specific", tableId: table.id },
        reservations,
        reference,
      ) !== null,
  }));
}

export function getTableAssignment(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
): TableAssignment | null {
  const reference = options.reference ?? new Date();

  return getAvailableTableAssignment(
    date,
    time,
    guestCount,
    preference,
    getBookings(date, options),
    reference,
  );
}

export function getAvailableTimeSlots(
  date: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TimeSlotAvailability[] {
  const reference = options.reference ?? new Date();
  const reservations = getBookings(date, options);
  const firstSlot = toMinutes(RESERVATION_CONFIG.openingTime);
  const lastSlot = Math.min(
    toMinutes(RESERVATION_CONFIG.latestStartTime),
    toMinutes(RESERVATION_CONFIG.closingTime) -
      RESERVATION_CONFIG.durationMinutes,
  );

  return Array.from(
    {
      length:
        Math.floor(
          (lastSlot - firstSlot) / RESERVATION_CONFIG.slotMinutes,
        ) + 1,
    },
    (_, index) => {
      const time = formatTime(
        firstSlot + index * RESERVATION_CONFIG.slotMinutes,
      );
      const availableTables = getAvailableTables(date, time, guestCount, {
        ...options,
        reference,
      }).filter((table) => table.available).length;
      const possible = getAvailableTableAssignment(
        date,
        time,
        guestCount,
        { kind: "automatic" },
        reservations,
        reference,
      );

      if (!possible) return { time, status: "unavailable" };

      const start = toMinutes(time);
      const activeReservations = reservations.filter((reservation) => {
        if (reservation.date !== date) return false;
        const interval = getReservationInterval(reservation);
        return overlaps(
          start,
          start + RESERVATION_CONFIG.slotMinutes,
          interval.start,
          interval.end,
        );
      }).length;

      return {
        time,
        status:
          activeReservations > 0 || availableTables <= 4
            ? "limited"
            : "available",
      };
    },
  );
}

export function reconcileReservationDraft(
  draft: ReservationDraft,
  reference = new Date(),
): ReservationDraft {
  if (!draft.date || !draft.guestCount) {
    return { ...draft, time: null, tablePreference: null };
  }

  const timeStillAvailable =
    draft.time !== null &&
    getAvailableTimeSlots(draft.date, draft.guestCount, { reference }).some(
      (slot) => slot.time === draft.time && slot.status !== "unavailable",
    );

  if (!timeStillAvailable || !draft.time || !draft.tablePreference) {
    return {
      ...draft,
      time: timeStillAvailable ? draft.time : null,
      tablePreference: timeStillAvailable ? draft.tablePreference : null,
    };
  }

  const assignment = getTableAssignment(
    draft.date,
    draft.time,
    draft.guestCount,
    draft.tablePreference,
    { reference },
  );

  return assignment
    ? draft
    : { ...draft, tablePreference: null };
}

export async function submitMockReservation(
  draft: ReservationDraft,
): Promise<ReservationConfirmation> {
  if (
    !draft.guestCount ||
    !draft.date ||
    !draft.time ||
    !draft.tablePreference
  ) {
    throw new Error("La reserva está incompleta.");
  }

  return {
    confirmationCode: `ALF-SIM-${Date.now().toString(36).toUpperCase()}`,
  };
}