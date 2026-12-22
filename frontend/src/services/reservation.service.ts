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
  RestaurantTable,
  TableAssignment,
  TableAssignmentResult,
  TableAvailability,
  TablePreference,
  TimeSlotAvailability,
} from "../types/reservation.type";
import { getTableAssignmentResult as calculateTableAssignment } from "./tableAssignmentEngine.ts";
import {
  getCanaryDateKey,
  getCanaryMinuteOfDay,
  isDateBeforeToday,
} from "../utils/reservationDate.ts";
import {
  isValidReservationDateKey,
  isValidGuestCount,
  isValidReservationTimeValue,
  parseReservationTime,
} from "../utils/reservationValidation.ts";

type ReservationInterval = {
  reservation: MockReservation;
  start: number;
  end: number;
};

type AvailabilityContext = {
  date: string;
  reference: Date;
  reservations: ReservationInterval[];
  reservationsByTable: Map<number, ReservationInterval[]>;
};

type AvailabilitySnapshot = {
  tables: TableAvailability[];
  freeTablesByZone: Map<ReservationZone, RestaurantTable[]>;
  requiredTables: number;
};

const RESERVATION_ZONES: readonly ReservationZone[] = ["terraza", "interior"];

export function isValidReservationTime(time: string): boolean {
  return isValidReservationTimeValue(time);
}

function toMinutes(time: string): number {
  const parsed = parseReservationTime(time);
  if (!parsed.valid) {
    throw new RangeError(`Hora de reserva no válida: ${time}`);
  }
  return parsed.minuteOfDay;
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

function createAvailabilityContext(
  date: string,
  reservations: readonly MockReservation[],
  reference: Date,
): AvailabilityContext {
  const reservationsByTable = new Map(
    RESTAURANT_TABLES.map((table) => [table.id, [] as ReservationInterval[]]),
  );
  const relevantReservations = reservations
    .filter((reservation) => reservation.date === date)
    .map((reservation) => {
      const start = toMinutes(reservation.startTime);
      return {
        reservation,
        start,
        end: start + RESERVATION_CONFIG.durationMinutes,
      };
    });

  for (const interval of relevantReservations) {
    for (const tableId of interval.reservation.tableIds) {
      reservationsByTable.get(tableId)?.push(interval);
    }
  }

  return {
    date,
    reference,
    reservations: relevantReservations,
    reservationsByTable,
  };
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

function isGloballyAvailable(
  start: number,
  guestCount: number,
  context: AvailabilityContext,
): boolean {
  const slotStart =
    Math.floor(start / RESERVATION_CONFIG.slotMinutes) *
    RESERVATION_CONFIG.slotMinutes;
  const slotEnd = slotStart + RESERVATION_CONFIG.slotMinutes;
  const arrivalsInSlot = context.reservations.filter(
    ({ start: reservationStart }) =>
      reservationStart >= slotStart && reservationStart < slotEnd,
  ).length;

  if (arrivalsInSlot >= RESERVATION_CONFIG.maxReservationsPerSlot) {
    return false;
  }

  const candidateEnd = start + RESERVATION_CONFIG.durationMinutes;
  const chairEvents = [
    { minute: start, change: guestCount },
    { minute: candidateEnd, change: -guestCount },
  ];

  for (const interval of context.reservations) {
    if (!overlaps(start, candidateEnd, interval.start, interval.end)) continue;

    chairEvents.push(
      {
        minute: Math.max(start, interval.start),
        change: interval.reservation.guestCount,
      },
      {
        minute: Math.min(candidateEnd, interval.end),
        change: -interval.reservation.guestCount,
      },
    );
  }

  chairEvents.sort((first, second) => first.minute - second.minute);
  let occupiedChairs = 0;

  for (let index = 0; index < chairEvents.length; ) {
    const minute = chairEvents[index].minute;
    let change = 0;

    while (
      index < chairEvents.length &&
      chairEvents[index].minute === minute
    ) {
      change += chairEvents[index].change;
      index += 1;
    }

    occupiedChairs += change;
    if (occupiedChairs > RESERVATION_CONFIG.totalChairs) return false;
  }

  return true;
}

function getGlobalAvailabilityReason(
  start: number,
  guestCount: number,
  context: AvailabilityContext,
): "SLOT_FULL" | "INSUFFICIENT_CHAIRS" | null {
  const slotStart =
    Math.floor(start / RESERVATION_CONFIG.slotMinutes) *
    RESERVATION_CONFIG.slotMinutes;
  const slotEnd = slotStart + RESERVATION_CONFIG.slotMinutes;
  const arrivalsInSlot = context.reservations.filter(
    ({ start: reservationStart }) =>
      reservationStart >= slotStart && reservationStart < slotEnd,
  ).length;

  if (arrivalsInSlot >= RESERVATION_CONFIG.maxReservationsPerSlot) {
    return "SLOT_FULL";
  }

  if (!isGloballyAvailable(start, guestCount, context)) {
    return "INSUFFICIENT_CHAIRS";
  }
  return null;
}

function getAvailabilitySnapshot(
  time: string,
  guestCount: number,
  context: AvailabilityContext,
): AvailabilitySnapshot {
  const requiredTables = getRequiredTableCount(guestCount);
  const start = toMinutes(time);
  const end = start + RESERVATION_CONFIG.durationMinutes;
  const freeTablesByZone = new Map<ReservationZone, RestaurantTable[]>(
    RESERVATION_ZONES.map((zone) => [zone, []]),
  );

  if (
    isValidReservationTime(time) &&
    !hasTimePassed(context.date, time, context.reference) &&
    isGloballyAvailable(start, guestCount, context)
  ) {
    for (const table of RESTAURANT_TABLES) {
      const tableIntervals = context.reservationsByTable.get(table.id) ?? [];
      const isFree = tableIntervals.every(
        (interval) => !overlaps(start, end, interval.start, interval.end),
      );

      if (isFree) freeTablesByZone.get(table.zone)?.push(table);
    }
  }

  return {
    tables: RESTAURANT_TABLES.map((table) => ({
      ...table,
      available:
        (freeTablesByZone.get(table.zone)?.length ?? 0) >= requiredTables &&
        freeTablesByZone.get(table.zone)?.some(({ id }) => id === table.id) ===
          true,
    })),
    freeTablesByZone,
    requiredTables,
  };
}

function getTableAssignmentFromSnapshot(
  snapshot: AvailabilitySnapshot,
  guestCount: number,
  preference: TablePreference,
): TableAssignment | null {
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];
  return calculateTableAssignment({
    tables: RESTAURANT_TABLES,
    freeTableIds,
    guestCount,
    preference,
  }).assignment;
}

export function getAvailableTables(
  date: string,
  time: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TableAvailability[] {
  if (!isValidReservationDateKey(date) || !isValidGuestCount(guestCount)) {
    return [];
  }
  if (!isValidReservationTimeValue(time)) return [];
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options),
    reference,
  );
  const snapshot = getAvailabilitySnapshot(time, guestCount, context);
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];

  return RESTAURANT_TABLES.map((table) => {
    const result = calculateTableAssignment({
      tables: RESTAURANT_TABLES,
      freeTableIds,
      guestCount,
      preference: { kind: "specific", tableId: table.id },
    });
    return { ...table, available: result.assignment !== null };
  });
}

export function getReservationAvailability(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
) {
  if (!isValidReservationDateKey(date) || !isValidGuestCount(guestCount)) {
    return {
      tables: RESTAURANT_TABLES.map((table) => ({ ...table, available: false })),
      assignmentReason: !isValidGuestCount(guestCount)
        ? "INVALID_GUEST_COUNT"
        : "INVALID_DATE",
      automaticAssignment: null,
      requestedAssignment: null,
    };
  }
  if (!isValidReservationTimeValue(time)) {
    return {
      tables: RESTAURANT_TABLES.map((table) => ({ ...table, available: false })),
      assignmentReason: "INVALID_TIME",
      automaticAssignment: null,
      requestedAssignment: null,
    };
  }
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options),
    reference,
  );
  const snapshot = getAvailabilitySnapshot(time, guestCount, context);
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];
  const tables = RESTAURANT_TABLES.map((table) => {
    const result = calculateTableAssignment({
      tables: RESTAURANT_TABLES,
      freeTableIds,
      guestCount,
      preference: { kind: "specific", tableId: table.id },
    });
    return { ...table, available: result.assignment !== null };
  });

  return {
    tables,
    assignmentReason: getTableAssignmentResult(
      date,
      time,
      guestCount,
      preference,
      options,
    ).reason,
    automaticAssignment: getTableAssignmentFromSnapshot(
      snapshot,
      guestCount,
      { kind: "automatic" },
    ),
    requestedAssignment: getTableAssignmentFromSnapshot(
      snapshot,
      guestCount,
      preference,
    ),
  };
}

export function getTableAssignment(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
): TableAssignment | null {
  if (!isValidReservationDateKey(date) || !isValidGuestCount(guestCount)) {
    return null;
  }
  if (!isValidReservationTimeValue(time)) return null;
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options),
    reference,
  );
  const snapshot = getAvailabilitySnapshot(time, guestCount, context);

  return getTableAssignmentFromSnapshot(snapshot, guestCount, preference);
}

export function getTableAssignmentResult(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
): TableAssignmentResult {
  if (!isValidGuestCount(guestCount)) {
    return { assignment: null, reason: "INVALID_GUEST_COUNT" };
  }
  if (!isValidReservationDateKey(date)) {
    return { assignment: null, reason: "INVALID_DATE" };
  }
  if (!isValidReservationTimeValue(time)) {
    return { assignment: null, reason: "INVALID_TIME" };
  }

  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options),
    reference,
  );
  if (hasTimePassed(date, time, reference)) {
    return { assignment: null, reason: "INVALID_TIME" };
  }
  const start = toMinutes(time);
  const globalReason = getGlobalAvailabilityReason(start, guestCount, context);
  if (globalReason) {
    return { assignment: null, reason: globalReason };
  }
  const snapshot = getAvailabilitySnapshot(time, guestCount, context);
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];

  return calculateTableAssignment({
    tables: RESTAURANT_TABLES,
    freeTableIds,
    guestCount,
    preference,
  });
}

export function getAvailableTimeSlots(
  date: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TimeSlotAvailability[] {
  if (!isValidReservationDateKey(date) || !isValidGuestCount(guestCount)) {
    return [];
  }
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options),
    reference,
  );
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
      const snapshot = getAvailabilitySnapshot(time, guestCount, context);
      const assignment = getTableAssignmentFromSnapshot(
        snapshot,
        guestCount,
        { kind: "automatic" },
      );

      return { time, status: assignment ? "available" : "unavailable" };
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

  const assignment = getTableAssignmentResult(
    draft.date,
    draft.time,
    draft.guestCount,
    draft.tablePreference,
    { reference },
  );

  return assignment.assignment
    ? draft
    : { ...draft, tablePreference: null };
}

export async function submitMockReservation(
  draft: ReservationDraft,
  reference = new Date(),
): Promise<ReservationConfirmation> {
  if (
    !draft.guestCount ||
    !draft.date ||
    !draft.time ||
    !draft.tablePreference
  ) {
    throw new Error("La reserva está incompleta.");
  }

  if (!isValidReservationTime(draft.time)) {
    throw new Error("La hora seleccionada no está dentro del horario disponible.");
  }
  if (!isValidReservationDateKey(draft.date)) {
    throw new Error("La fecha seleccionada no es válida.");
  }
  if (!isValidGuestCount(draft.guestCount)) {
    throw new Error("El número de comensales no es válido.");
  }

  const assignmentResult = getTableAssignmentResult(
    draft.date,
    draft.time,
    draft.guestCount,
    draft.tablePreference,
    { reference },
  );
  if (!assignmentResult.assignment) {
    throw new Error("La disponibilidad ha cambiado. Elige otra hora o mesa.");
  }

  return {
    confirmationCode: `ALF-SIM-${Date.now().toString(36).toUpperCase()}`,
  };
}