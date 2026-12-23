/** Implementación propia del frontend cubierta por esta documentación. */

import { getMockReservations } from "../mocks/reservations.ts";
import {
  DEFAULT_RESTAURANT_CONFIGURATION,
  getPhysicalTableCapacity,
  validateRestaurantConfiguration,
} from "./reservationConfig.ts";
import type { RestaurantConfiguration } from "./reservationConfig.ts";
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
  getZonedDateTimeTimestamp,
  isDateBeforeToday,
} from "../utils/reservationDate.ts";
import {
  isValidReservationDateKey,
  isValidGuestCount,
  isValidReservationTimeValue,
  parseReservationTime,
  getEffectiveLatestStart,
} from "../utils/reservationValidation.ts";

/**
 * Describe el tipo o contrato ReservationInterval utilizado por el frontend.
 */
type ReservationInterval = {
  reservation: MockReservation;
  start: number;
  end: number;
  arrivalMinute: number;
};

/**
 * Describe el tipo o contrato AvailabilityContext utilizado por el frontend.
 */
type AvailabilityContext = {
  date: string;
  reference: Date;
  reservations: ReservationInterval[];
  reservationsByTable: Map<number, ReservationInterval[]>;
};

/**
 * Describe el tipo o contrato AvailabilitySnapshot utilizado por el frontend.
 */
type AvailabilitySnapshot = {
  tables: TableAvailability[];
  freeTablesByZone: Map<ReservationZone, RestaurantTable[]>;
  requiredTables: number;
};

const RESERVATION_ZONES: readonly ReservationZone[] = ["terraza", "interior"];

/**
 * Ejecuta la lógica de createReservationService en el flujo del frontend.
 */
export function createReservationService(
  configuration: import("./reservationConfig").RestaurantConfiguration,
) {
  const configurationErrors = validateRestaurantConfiguration(configuration);
  if (configurationErrors.length > 0) {
    throw new RangeError(
      `Configuración del restaurante no válida: ${configurationErrors.join(", ")}`,
    );
  }

  return {
    getAvailableTables: (
      date: string,
      time: string,
      guestCount: number,
      options: AvailabilityOptions = {},
    ) => getAvailableTables(date, time, guestCount, {
      ...options,
      configuration,
    }),
    getAvailableTimeSlots: (
      date: string,
      guestCount: number,
      options: AvailabilityOptions = {},
    ) => getAvailableTimeSlots(date, guestCount, {
      ...options,
      configuration,
    }),
    getTableAssignment: (
      date: string,
      time: string,
      guestCount: number,
      preference: TablePreference,
      options: AvailabilityOptions = {},
    ) => getTableAssignment(date, time, guestCount, preference, {
      ...options,
      configuration,
    }),
    getReservationAvailability: (
      date: string,
      time: string,
      guestCount: number,
      preference: TablePreference,
      options: AvailabilityOptions = {},
    ) => getReservationAvailability(date, time, guestCount, preference, {
      ...options,
      configuration,
    }),
    getTableAssignmentResult: (
      date: string,
      time: string,
      guestCount: number,
      preference: TablePreference,
      options: AvailabilityOptions = {},
    ) => getTableAssignmentResult(date, time, guestCount, preference, {
      ...options,
      configuration,
    }),
    reconcileReservationDraft: (
      draft: ReservationDraft,
      reference = new Date(),
      reservations?: readonly MockReservation[],
    ) => reconcileReservationDraft(
      draft,
      reference,
      configuration,
      reservations,
    ),
    submitMockReservation: (
      draft: ReservationDraft,
      reference = new Date(),
      reservations?: readonly MockReservation[],
    ) => submitMockReservation(
      draft,
      reference,
      configuration,
      reservations,
    ),
  };
}

/**
 * Ejecuta la lógica de isValidReservationTime en el flujo del frontend.
 */
export function isValidReservationTime(
  time: string,
  configuration?: import("./reservationConfig").RestaurantConfiguration,
): boolean {
  return isValidReservationTimeValue(
    time,
    configuration?.reservation ?? DEFAULT_RESTAURANT_CONFIGURATION.reservation,
  );
}

/**
 * Ejecuta la lógica de toMinutes( en el flujo del frontend.
 */
function toMinutes(time: string): number {
  const parsed = parseReservationTime(time);
  if (!parsed.valid) {
    throw new RangeError(`Hora de reserva no válida: ${time}`);
  }
  return parsed.minuteOfDay;
}

/**
 * Ejecuta la lógica de formatTime( en el flujo del frontend.
 */
function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;
}

/**
 * Ejecuta la lógica de getRequiredTableCount( en el flujo del frontend.
 */
function getRequiredTableCount(
  guestCount: number,
  configuration: RestaurantConfiguration,
): number {
  if (
    !Number.isInteger(guestCount) ||
    guestCount < 1 ||
    guestCount > configuration.reservation.maxGuests
  ) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }

  if (guestCount <= configuration.assignment.singleTableCapacity) return 1;
  return Math.max(
    2,
    Math.ceil(
      (guestCount - configuration.assignment.groupHeadSeats) /
        configuration.assignment.seatsPerTable,
    ),
  );
}

/**
 * Ejecuta la lógica de getTableCapacity en el flujo del frontend.
 */
export function getTableCapacity(
  tableCount: number,
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
): number {
  if (
    !Number.isInteger(tableCount) ||
    tableCount < 1 ||
    tableCount > Math.max(
      configuration.tables.filter((table) => table.zone === "terraza").length,
      configuration.tables.filter((table) => table.zone === "interior").length,
    )
  ) {
    throw new RangeError("El número de mesas está fuera del rango disponible.");
  }

  return getPhysicalTableCapacity(tableCount, configuration.assignment);
}

/**
 * Ejecuta la lógica de getBookings( en el flujo del frontend.
 */
function getBookings(
  date: string,
  { reference = new Date(), reservations }: AvailabilityOptions,
  configuration: RestaurantConfiguration,
): readonly MockReservation[] {
  return reservations ??
    getMockReservations(date, reference, configuration.reservation.timeZone);
}

/**
 * Ejecuta la lógica de createAvailabilityContext( en el flujo del frontend.
 */
function createAvailabilityContext(
  date: string,
  reservations: readonly MockReservation[],
  reference: Date,
  configuration: RestaurantConfiguration,
): AvailabilityContext {
  const reservationsByTable = new Map(
    configuration.tables.map((table) => [table.id, [] as ReservationInterval[]]),
  );
  const relevantReservations = reservations
    .filter((reservation) => reservation.date === date)
    .map((reservation) => {
      const start = getZonedDateTimeTimestamp(
        reservation.date,
        reservation.startTime,
        configuration.reservation.timeZone,
      );
      if (start === null) {
        throw new RangeError(
          `Hora de reserva existente no válida o ambigua: ${reservation.date} ${reservation.startTime} (${configuration.reservation.timeZone})`,
        );
      }
      return {
        reservation,
        start,
        end: start + configuration.reservation.durationMinutes * 60_000,
        arrivalMinute: toMinutes(reservation.startTime),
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

/**
 * Ejecuta la lógica de hasTimePassed( en el flujo del frontend.
 */
function hasTimePassed(
  date: string,
  time: string,
  reference: Date,
  configuration: RestaurantConfiguration["reservation"],
): boolean {
  const today = getCanaryDateKey(reference, configuration.timeZone);
  const passed =
    isDateBeforeToday(date, today) ||
    (date === today && toMinutes(time) <=
      getCanaryMinuteOfDay(reference, configuration.timeZone));
  if (passed) return true;
  const reservationTimestamp = getZonedDateTimeTimestamp(
    date,
    time,
    configuration.timeZone,
  );
  return reservationTimestamp === null ||
    reservationTimestamp - reference.getTime() <
      configuration.minimumAdvanceMinutes * 60_000;
}

/**
 * Ejecuta la lógica de overlaps( en el flujo del frontend.
 */
function overlaps(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
): boolean {
  return firstStart < secondEnd && secondStart < firstEnd;
}

/**
 * Ejecuta la lógica de getArrivalSlotBounds( en el flujo del frontend.
 */
function getArrivalSlotBounds(
  arrivalMinute: number,
  configuration: RestaurantConfiguration["reservation"],
): { start: number; end: number } {
  const openingTime = toMinutes(configuration.openingTime);
  const slotStart =
    openingTime +
    Math.floor((arrivalMinute - openingTime) / configuration.slotMinutes) *
      configuration.slotMinutes;
  return { start: slotStart, end: slotStart + configuration.slotMinutes };
}

/**
 * Ejecuta la lógica de isGloballyAvailable( en el flujo del frontend.
 */
function isGloballyAvailable(
  start: number,
  arrivalMinute: number,
  guestCount: number,
  context: AvailabilityContext,
  reservationConfiguration: RestaurantConfiguration["reservation"],
): boolean {
  const { start: slotStart, end: slotEnd } = getArrivalSlotBounds(
    arrivalMinute,
    reservationConfiguration,
  );
  const arrivalsInSlot = context.reservations.filter(
    ({ arrivalMinute: reservationMinute }) =>
      reservationMinute >= slotStart && reservationMinute < slotEnd,
  ).length;

  if (arrivalsInSlot >= reservationConfiguration.maxReservationsPerSlot) {
    return false;
  }

  const candidateEnd = start + reservationConfiguration.durationMinutes * 60_000;
  const chairEvents = [
    { timestamp: start, change: guestCount },
    { timestamp: candidateEnd, change: -guestCount },
  ];

  for (const interval of context.reservations) {
    if (!overlaps(start, candidateEnd, interval.start, interval.end)) continue;

    chairEvents.push(
      {
        timestamp: Math.max(start, interval.start),
        change: interval.reservation.guestCount,
      },
      {
        timestamp: Math.min(candidateEnd, interval.end),
        change: -interval.reservation.guestCount,
      },
    );
  }

  chairEvents.sort((first, second) => first.timestamp - second.timestamp);
  let occupiedChairs = 0;

  for (let index = 0; index < chairEvents.length; ) {
    const timestamp = chairEvents[index].timestamp;
    let change = 0;

    while (
      index < chairEvents.length &&
      chairEvents[index].timestamp === timestamp
    ) {
      change += chairEvents[index].change;
      index += 1;
    }

    occupiedChairs += change;
    if (occupiedChairs > reservationConfiguration.totalChairs) return false;
  }

  return true;
}

/**
 * Ejecuta la lógica de getGlobalAvailabilityReason( en el flujo del frontend.
 */
function getGlobalAvailabilityReason(
  start: number,
  arrivalMinute: number,
  guestCount: number,
  context: AvailabilityContext,
  reservationConfiguration: RestaurantConfiguration["reservation"],
): "SLOT_FULL" | "INSUFFICIENT_CHAIRS" | null {
  const { start: slotStart, end: slotEnd } = getArrivalSlotBounds(
    arrivalMinute,
    reservationConfiguration,
  );
  const arrivalsInSlot = context.reservations.filter(
    ({ arrivalMinute: reservationMinute }) =>
      reservationMinute >= slotStart && reservationMinute < slotEnd,
  ).length;

  if (arrivalsInSlot >= reservationConfiguration.maxReservationsPerSlot) {
    return "SLOT_FULL";
  }

  if (
    !isGloballyAvailable(
      start,
      arrivalMinute,
      guestCount,
      context,
      reservationConfiguration,
    )
  ) {
    return "INSUFFICIENT_CHAIRS";
  }
  return null;
}

/**
 * Ejecuta la lógica de getAvailabilitySnapshot( en el flujo del frontend.
 */
function getAvailabilitySnapshot(
  time: string,
  guestCount: number,
  context: AvailabilityContext,
  configuration: RestaurantConfiguration,
): AvailabilitySnapshot {
  const { reservation: reservationConfiguration, tables } = configuration;
  const requiredTables = getRequiredTableCount(guestCount, configuration);
  const start = getZonedDateTimeTimestamp(
    context.date,
    time,
    reservationConfiguration.timeZone,
  );
  const arrivalMinute = toMinutes(time);
  const end =
    start === null
      ? null
      : start + reservationConfiguration.durationMinutes * 60_000;
  const freeTablesByZone = new Map<ReservationZone, RestaurantTable[]>(
    RESERVATION_ZONES.map((zone) => [zone, []]),
  );

  if (
    isValidReservationTimeValue(time, reservationConfiguration) &&
    !hasTimePassed(
      context.date,
      time,
      context.reference,
      reservationConfiguration,
    ) &&
    start !== null &&
    isGloballyAvailable(
      start,
      arrivalMinute,
      guestCount,
      context,
      reservationConfiguration,
    )
  ) {
    for (const table of tables) {
      const tableIntervals = context.reservationsByTable.get(table.id) ?? [];
      const isFree = tableIntervals.every(
        (interval) =>
          end === null || !overlaps(start, end, interval.start, interval.end),
      );

      if (isFree) freeTablesByZone.get(table.zone)?.push(table);
    }
  }

  return {
    tables: tables.map((table) => ({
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

/**
 * Ejecuta la lógica de getTableAssignmentFromSnapshot( en el flujo del frontend.
 */
function getTableAssignmentFromSnapshot(
  snapshot: AvailabilitySnapshot,
  guestCount: number,
  preference: TablePreference,
  configuration: RestaurantConfiguration,
): TableAssignment | null {
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];
  return calculateTableAssignment({
    tables: configuration.tables,
    freeTableIds,
    guestCount,
    preference,
    configuration,
  }).assignment;
}

/**
 * Ejecuta la lógica de getAvailableTables en el flujo del frontend.
 */
export function getAvailableTables(
  date: string,
  time: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TableAvailability[] {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return [];
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) return [];
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options, configuration),
    reference,
    configuration,
  );
  const snapshot = getAvailabilitySnapshot(
    time,
    guestCount,
    context,
    configuration,
  );
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];

  return configuration.tables.map((table) => {
    const result = calculateTableAssignment({
      tables: configuration.tables,
      freeTableIds,
      guestCount,
      preference: { kind: "specific", tableId: table.id },
      configuration,
    });
    return { ...table, available: result.assignment !== null };
  });
}

/**
 * Ejecuta la lógica de getReservationAvailability en el flujo del frontend.
 */
export function getReservationAvailability(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
) {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return {
      tables: configuration.tables.map((table) => ({ ...table, available: false })),
      assignmentReason: !isValidGuestCount(
        guestCount,
        configuration.reservation,
      )
        ? "INVALID_GUEST_COUNT"
        : "INVALID_DATE",
      automaticAssignment: null,
      requestedAssignment: null,
    };
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) {
    return {
      tables: configuration.tables.map((table) => ({ ...table, available: false })),
      assignmentReason: "INVALID_TIME",
      automaticAssignment: null,
      requestedAssignment: null,
    };
  }
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options, configuration),
    reference,
    configuration,
  );
  const snapshot = getAvailabilitySnapshot(
    time,
    guestCount,
    context,
    configuration,
  );
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];
  const tables = configuration.tables.map((table) => {
    const result = calculateTableAssignment({
      tables: configuration.tables,
      freeTableIds,
      guestCount,
      preference: { kind: "specific", tableId: table.id },
      configuration,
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
      { ...options, configuration },
    ).reason,
    automaticAssignment: getTableAssignmentFromSnapshot(
      snapshot,
      guestCount,
      { kind: "automatic" },
      configuration,
    ),
    requestedAssignment: getTableAssignmentFromSnapshot(
      snapshot,
      guestCount,
      preference,
      configuration,
    ),
  };
}

/**
 * Ejecuta la lógica de getTableAssignment en el flujo del frontend.
 */
export function getTableAssignment(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
): TableAssignment | null {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return null;
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) return null;
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options, configuration),
    reference,
    configuration,
  );
  const snapshot = getAvailabilitySnapshot(
    time,
    guestCount,
    context,
    configuration,
  );

  return getTableAssignmentFromSnapshot(
    snapshot,
    guestCount,
    preference,
    configuration,
  );
}

/**
 * Ejecuta la lógica de getTableAssignmentResult en el flujo del frontend.
 */
export function getTableAssignmentResult(
  date: string,
  time: string,
  guestCount: number,
  preference: TablePreference,
  options: AvailabilityOptions = {},
): TableAssignmentResult {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  if (!isValidGuestCount(guestCount, configuration.reservation)) {
    return { assignment: null, reason: "INVALID_GUEST_COUNT" };
  }
  if (!isValidReservationDateKey(date)) {
    return { assignment: null, reason: "INVALID_DATE" };
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) {
    return { assignment: null, reason: "INVALID_TIME" };
  }

  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options, configuration),
    reference,
    configuration,
  );
  if (hasTimePassed(date, time, reference, configuration.reservation)) {
    return { assignment: null, reason: "INVALID_TIME" };
  }
  const start = getZonedDateTimeTimestamp(date, time, configuration.reservation.timeZone);
  if (start === null) {
    return { assignment: null, reason: "INVALID_TIME" };
  }
  const globalReason = getGlobalAvailabilityReason(
    start,
    toMinutes(time),
    guestCount,
    context,
    configuration.reservation,
  );
  if (globalReason) {
    return { assignment: null, reason: globalReason };
  }
  const snapshot = getAvailabilitySnapshot(
    time,
    guestCount,
    context,
    configuration,
  );
  const freeTableIds = [
    ...(snapshot.freeTablesByZone.get("terraza") ?? []).map(({ id }) => id),
    ...(snapshot.freeTablesByZone.get("interior") ?? []).map(({ id }) => id),
  ];

  return calculateTableAssignment({
    tables: configuration.tables,
    freeTableIds,
    guestCount,
    preference,
    configuration,
  });
}

/**
 * Ejecuta la lógica de getAvailableTimeSlots en el flujo del frontend.
 */
export function getAvailableTimeSlots(
  date: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TimeSlotAvailability[] {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return [];
  }
  const reference = options.reference ?? new Date();
  const context = createAvailabilityContext(
    date,
    getBookings(date, options, configuration),
    reference,
    configuration,
  );
  const reservationConfiguration = configuration.reservation;
  const firstSlot = toMinutes(reservationConfiguration.openingTime);
  const latestSlot = getEffectiveLatestStart(
    reservationConfiguration,
  );
  if (latestSlot === null) return [];
  const lastSlot = latestSlot;

  return Array.from(
    {
      length:
        Math.floor(
          (lastSlot - firstSlot) / reservationConfiguration.slotMinutes,
        ) + 1,
    },
    (_, index) => {
      const time = formatTime(
        firstSlot + index * reservationConfiguration.slotMinutes,
      );
      const snapshot = getAvailabilitySnapshot(
        time,
        guestCount,
        context,
        configuration,
      );
      const assignment = getTableAssignmentFromSnapshot(
        snapshot,
        guestCount,
        { kind: "automatic" },
        configuration,
      );

      return { time, status: assignment ? "available" : "unavailable" };
    },
  );
}

/**
 * Ejecuta la lógica de reconcileReservationDraft en el flujo del frontend.
 */
export function reconcileReservationDraft(
  draft: ReservationDraft,
  reference = new Date(),
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
  reservations?: readonly MockReservation[],
): ReservationDraft {
  if (!draft.date || !draft.guestCount) {
    return { ...draft, time: null, tablePreference: null };
  }

  const timeStillAvailable =
    draft.time !== null &&
    getAvailableTimeSlots(draft.date, draft.guestCount, {
      reference,
      configuration,
      reservations,
    }).some(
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
    { reference, configuration, reservations },
  );

  return assignment.assignment
    ? draft
    : { ...draft, tablePreference: null };
}

/**
 * Ejecuta la lógica asíncrona de submitMockReservation en el flujo del frontend.
 */
export async function submitMockReservation(
  draft: ReservationDraft,
  reference = new Date(),
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
  reservations?: readonly MockReservation[],
): Promise<ReservationConfirmation> {
  if (
    !draft.guestCount ||
    !draft.date ||
    !draft.time ||
    !draft.tablePreference
  ) {
    throw new Error("La reserva está incompleta.");
  }

  if (!isValidReservationTime(draft.time, configuration)) {
    throw new Error("La hora seleccionada no está dentro del horario disponible.");
  }
  if (!isValidReservationDateKey(draft.date)) {
    throw new Error("La fecha seleccionada no es válida.");
  }
  if (!isValidGuestCount(draft.guestCount, configuration.reservation)) {
    throw new Error("El número de comensales no es válido.");
  }

  const assignmentResult = getTableAssignmentResult(
    draft.date,
    draft.time,
    draft.guestCount,
    draft.tablePreference,
    { reference, configuration, reservations },
  );
  if (!assignmentResult.assignment) {
    throw new Error("La disponibilidad ha cambiado. Elige otra hora o mesa.");
  }

  return {
    confirmationCode: `ALF-SIM-${Date.now().toString(36).toUpperCase()}`,
  };
}