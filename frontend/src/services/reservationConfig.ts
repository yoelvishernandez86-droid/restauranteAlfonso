/** Implementación propia del frontend cubierta por esta documentación. */

import type {
  ReservationZone,
  RestaurantTable,
} from "../types/reservation.type";

/** Constante exportada RESERVATION_CONFIG usada por el flujo de reservas. */
export const RESERVATION_CONFIG = {
  timeZone: "Atlantic/Canary",
  openingTime: "12:00",
  closingTime: "22:00",
  // La duración de 90 minutos permite reservar hasta la hora de cierre.
  latestStartTime: "20:30",
  slotMinutes: 30,
  durationMinutes: 90,
  maxReservationsPerSlot: 2,
  maxGuests: 22,
  totalChairs: 42,
  allowIndoorHeadSeatsAsLastResort: true,
  minimumAdvanceMinutes: 0,
} as const;

/** Constante exportada TABLE_ASSIGNMENT_CONFIG usada por el flujo de reservas. */
export const TABLE_ASSIGNMENT_CONFIG = {
  terraceSmallTablePriority: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const,
  terraceThreePersonPriority: [9, 10, 1, 2, 3, 4, 5, 6, 7, 8] as const,
  terracePairTables: [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
    [9, 10],
  ] as const,
  terracePreferredSequences: [
    [1],
    [1, 2],
    [1, 2, 4],
    [1, 2, 4, 3],
    [1, 2, 4, 3, 6],
    [1, 2, 4, 3, 6, 5],
    [1, 2, 4, 3, 6, 5, 8],
    [1, 2, 4, 3, 6, 5, 8, 7],
    [1, 2, 4, 3, 6, 5, 8, 7, 9],
    [1, 2, 4, 3, 6, 5, 8, 7, 9, 10],
  ] as readonly (readonly number[])[],
  terraceOriginTwoSequences: [
    [2],
    [2, 1],
    [2, 1, 4],
    [2, 1, 4, 3],
    [2, 1, 4, 3, 6],
    [2, 1, 4, 3, 6, 5],
    [2, 1, 4, 3, 6, 5, 8],
    [2, 1, 4, 3, 6, 5, 8, 7],
    [2, 1, 4, 3, 6, 5, 8, 7, 9],
    [2, 1, 4, 3, 6, 5, 8, 7, 9, 10],
  ] as readonly (readonly number[])[],
  terraceThreeTableAlternatives: [4, 6, 8] as const,
  interiorTableOrder: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const,
  interiorReverseOrderOrigins: [16, 17, 18, 19, 20] as const,
  terraceEightPersonPreferences: {
    1: [1, 2, 4],
    2: [2, 1, 4],
    3: [3, 4, 2],
    4: [4, 3, 2],
    5: [5, 6, 4],
    6: [6, 5, 4],
    7: [7, 8, 6],
    8: [8, 7, 6],
    9: [9, 10, 8],
    10: [10, 9, 6],
  } as Readonly<Record<number, readonly number[]>>,
  seatsPerTable: 2,
  singleTableCapacity: 3,
  singleTableHeadSeats: 1,
  groupHeadSeats: 2,
} as const;

/**
 * Describe el tipo o contrato RestaurantConfiguration utilizado por el frontend.
 */
export type RestaurantConfiguration = {
  reservation: {
    timeZone: string;
    openingTime: string;
    closingTime: string;
    latestStartTime: string;
    slotMinutes: number;
    durationMinutes: number;
    maxReservationsPerSlot: number;
    maxGuests: number;
    totalChairs: number;
    allowIndoorHeadSeatsAsLastResort: boolean;
    minimumAdvanceMinutes: number;
  };
  tables: readonly RestaurantTable[];
  assignment: {
    terraceThreeTableAlternatives: readonly number[];
    terraceThreePersonPriority: readonly number[];
    terraceSmallTablePriority: readonly number[];
    terracePreferredSequences: readonly (readonly number[])[];
    terraceOriginTwoSequences: readonly (readonly number[])[];
    interiorTableOrder: readonly number[];
    interiorReverseOrderOrigins: readonly number[];
    terracePairTables: readonly (readonly number[])[];
    terraceEightPersonPreferences: Readonly<Record<number, readonly number[]>>;
    seatsPerTable: number;
    singleTableCapacity: number;
    singleTableHeadSeats: number;
    groupHeadSeats: number;
  };
};

/**
 * Ejecuta la lógica de createRestaurantConfiguration en el flujo del frontend.
 */
export function createRestaurantConfiguration(
  overrides: Partial<{
    reservation: Partial<RestaurantConfiguration["reservation"]>;
    tables: readonly RestaurantTable[];
    assignment: Partial<RestaurantConfiguration["assignment"]>;
  }> = {},
): RestaurantConfiguration {
  return {
    reservation: {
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
      minimumAdvanceMinutes: RESERVATION_CONFIG.minimumAdvanceMinutes,
      ...overrides.reservation,
    },
    tables: overrides.tables ?? RESTAURANT_TABLES,
    assignment: {
      terraceThreeTableAlternatives:
        TABLE_ASSIGNMENT_CONFIG.terraceThreeTableAlternatives,
      terraceThreePersonPriority:
        TABLE_ASSIGNMENT_CONFIG.terraceThreePersonPriority,
      terraceSmallTablePriority:
        TABLE_ASSIGNMENT_CONFIG.terraceSmallTablePriority,
      terracePreferredSequences:
        TABLE_ASSIGNMENT_CONFIG.terracePreferredSequences,
      terraceOriginTwoSequences:
        TABLE_ASSIGNMENT_CONFIG.terraceOriginTwoSequences,
      interiorTableOrder: TABLE_ASSIGNMENT_CONFIG.interiorTableOrder,
      interiorReverseOrderOrigins:
        TABLE_ASSIGNMENT_CONFIG.interiorReverseOrderOrigins,
      terracePairTables: TABLE_ASSIGNMENT_CONFIG.terracePairTables,
      terraceEightPersonPreferences:
        TABLE_ASSIGNMENT_CONFIG.terraceEightPersonPreferences,
      seatsPerTable: TABLE_ASSIGNMENT_CONFIG.seatsPerTable,
      singleTableCapacity: TABLE_ASSIGNMENT_CONFIG.singleTableCapacity,
      singleTableHeadSeats: TABLE_ASSIGNMENT_CONFIG.singleTableHeadSeats,
      groupHeadSeats: TABLE_ASSIGNMENT_CONFIG.groupHeadSeats,
      ...overrides.assignment,
    },
  };
}

/**
 * Ejecuta la lógica de getPhysicalTableCapacity en el flujo del frontend.
 */
export function getPhysicalTableCapacity(
  tableCount: number,
  assignment = DEFAULT_RESTAURANT_CONFIGURATION.assignment,
): number {
  if (!Number.isInteger(tableCount) || tableCount < 1) {
    throw new RangeError("El número de mesas debe ser mayor que cero.");
  }
  return tableCount === 1
    ? assignment.singleTableCapacity
    : tableCount * assignment.seatsPerTable + assignment.groupHeadSeats;
}

/**
 * Ejecuta la lógica de getHeadSeatsLimit en el flujo del frontend.
 */
export function getHeadSeatsLimit(
  tableCount: number,
  assignment = DEFAULT_RESTAURANT_CONFIGURATION.assignment,
): number {
  if (!Number.isInteger(tableCount) || tableCount < 1) {
    throw new RangeError("El número de mesas debe ser mayor que cero.");
  }
  return tableCount === 1
    ? assignment.singleTableHeadSeats
    : assignment.groupHeadSeats;
}

const TERRACE_TABLE_POSITIONS = [
  [824, 520],
  [720, 520],
  [824, 416],
  [720, 416],
  [824, 312],
  [720, 312],
  [824, 208],
  [720, 208],
  [552, 208],
  [552, 312],
] as const;

const INTERIOR_TABLE_POSITIONS = [
  [352, 488],
  [352, 384],
  [352, 280],
  [352, 176],
  [352, 72],
  [200, 72],
  [96, 176],
  [96, 280],
  [96, 384],
  [96, 488],
] as const;

/** Constante exportada RESTAURANT_TABLES usada por el flujo de reservas. */
export const RESTAURANT_TABLES: RestaurantTable[] = [
  ...TERRACE_TABLE_POSITIONS.map(([x, y], index) => ({
    id: index + 1,
    number: index + 1,
    zone: "terraza" as ReservationZone,
    x,
    y,
    normalChairCount: index >= 8 ? 3 : 2,
  })),
  ...INTERIOR_TABLE_POSITIONS.map(([x, y], index) => ({
    id: index + 11,
    number: index + 11,
    zone: "interior" as ReservationZone,
    x,
    y,
    normalChairCount: 2,
  })),
];

/** Constante exportada DEFAULT_RESTAURANT_CONFIGURATION usada por el flujo de reservas. */
export const DEFAULT_RESTAURANT_CONFIGURATION =
  createRestaurantConfiguration();

/**
 * Ejecuta la lógica de validateRestaurantConfiguration en el flujo del frontend.
 */
export function validateRestaurantConfiguration(
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
): string[] {
  const { reservation, tables, assignment } = configuration;
  const errors: string[] = [];
  if (new Set(tables.map((table) => table.id)).size !== tables.length) {
    errors.push("uniqueTableIds");
  }
  const physicalChairCount = tables.reduce(
    (total, table) => total + table.normalChairCount,
    0,
  );
  if (physicalChairCount < reservation.totalChairs) {
    errors.push("totalChairs");
  }
  for (const table of tables) {
    if (!Number.isInteger(table.normalChairCount) || table.normalChairCount < 1) {
      errors.push(`table${table.id}ChairCount`);
    }
  }
  for (const pair of assignment.terracePairTables) {
    if (
      pair.some(
        (tableId) =>
          !tables.some((table) => table.id === tableId && table.zone === "terraza"),
      )
    ) {
      errors.push("terracePairReference");
    }
  }
  const interiorIds = tables
    .filter((table) => table.zone === "interior")
    .map((table) => table.id);
  if (
    new Set(assignment.interiorTableOrder).size !==
      assignment.interiorTableOrder.length ||
    interiorIds.length !== assignment.interiorTableOrder.length ||
    assignment.interiorTableOrder.some((tableId) => !interiorIds.includes(tableId))
  ) {
    errors.push("interiorTableOrder");
  }
  if (
    new Set(assignment.interiorReverseOrderOrigins).size !==
      assignment.interiorReverseOrderOrigins.length ||
    assignment.interiorReverseOrderOrigins.some(
      (tableId) => !interiorIds.includes(tableId),
    )
  ) {
    errors.push("interiorReverseOrderOrigins");
  }
  if (
    !Number.isInteger(reservation.slotMinutes) ||
    reservation.slotMinutes <= 0 ||
    !Number.isInteger(reservation.durationMinutes) ||
    reservation.durationMinutes <= 0 ||
    reservation.minimumAdvanceMinutes < 0 ||
    !Number.isInteger(reservation.minimumAdvanceMinutes)
  ) {
    errors.push("reservationIntervals");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: reservation.timeZone });
  } catch {
    errors.push("timeZone");
  }
  for (const sequence of [
    ...assignment.terracePreferredSequences,
    ...assignment.terraceOriginTwoSequences,
  ]) {
    if (
      new Set(sequence).size !== sequence.length ||
      sequence.some(
        (tableId) =>
          !tables.some(
            (table) => table.id === tableId && table.zone === "terraza",
          ),
      )
    ) {
      errors.push("terraceSequence");
    }
  }
  for (const sequence of Object.values(
    assignment.terraceEightPersonPreferences,
  )) {
    if (
      new Set(sequence).size !== sequence.length ||
      sequence.some(
        (tableId) =>
          !tables.some(
            (table) => table.id === tableId && table.zone === "terraza",
          ),
      )
    ) {
      errors.push("provisionalTerraceSequence");
    }
  }
  for (const time of [
    reservation.openingTime,
    reservation.latestStartTime,
    reservation.closingTime,
  ]) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      errors.push("reservationTimeFormat");
    }
  }
  const timeToMinutes = (value: string): number | null => {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  };
  const opening = timeToMinutes(reservation.openingTime);
  const latest = timeToMinutes(reservation.latestStartTime);
  const closing = timeToMinutes(reservation.closingTime);
  if (opening === null || closing === null || opening >= closing) {
    errors.push("openingClosing");
  }
  if (
    latest === null ||
    closing === null ||
    latest > closing
  ) {
    errors.push("latestStartClosing");
  }
  if (latest !== null && opening !== null && latest < opening) {
    errors.push("latestStartOpening");
  }
  if (
    opening !== null &&
    closing !== null &&
    reservation.durationMinutes > closing - opening
  ) {
    errors.push("durationOutsideOpeningHours");
  }
  if (new Set(assignment.terraceThreeTableAlternatives).size !==
      assignment.terraceThreeTableAlternatives.length) {
    errors.push("terraceThreeTableAlternativesDuplicate");
  }
  for (const alternative of assignment.terraceThreeTableAlternatives) {
    if (
      !tables.some(
        (table) => table.id === alternative && table.zone === "terraza",
      )
    ) {
      errors.push("terraceThreeTableAlternativesReference");
    }
  }
  for (const priority of [
    assignment.terraceThreePersonPriority,
    assignment.terraceSmallTablePriority,
  ]) {
    if (
      new Set(priority).size !== priority.length ||
      priority.some(
        (tableId) =>
          !tables.some((table) => table.id === tableId && table.zone === "terraza"),
      )
    ) {
      errors.push("terracePriorityReference");
    }
  }
  if (reservation.maxReservationsPerSlot <= 0 ||
      !Number.isInteger(reservation.maxReservationsPerSlot)) {
    errors.push("maxReservationsPerSlot");
  }
  if (reservation.maxGuests <= 0 ||
      !Number.isInteger(reservation.maxGuests)) {
    errors.push("maxGuests");
  }
  if (!Number.isInteger(reservation.totalChairs) || reservation.totalChairs < 1) {
    errors.push("totalChairs");
  }
  if (
    tables.length === 0 ||
    tables.some(
      (table) =>
        !Number.isInteger(table.id) ||
        table.id < 1 ||
        !Number.isFinite(table.x) ||
        !Number.isFinite(table.y) ||
        !["terraza", "interior"].includes(table.zone),
    )
  ) {
    errors.push("tables");
  }
  if (
    !Number.isInteger(assignment.seatsPerTable) ||
    assignment.seatsPerTable <= 0 ||
    !Number.isInteger(assignment.singleTableCapacity) ||
    assignment.singleTableCapacity <= 0 ||
    !Number.isInteger(assignment.singleTableHeadSeats) ||
    assignment.singleTableHeadSeats < 0 ||
    !Number.isInteger(assignment.groupHeadSeats) ||
    assignment.groupHeadSeats < 0 ||
    assignment.singleTableCapacity >
      assignment.seatsPerTable + assignment.singleTableHeadSeats
  ) {
    errors.push("assignmentCapacity");
  }
  const maximumZoneCapacity = (zone: ReservationZone) => {
    const zoneTables = tables.filter((table) => table.zone === zone);
    if (zoneTables.length === 0) return 0;
    const normalSeats = zoneTables.reduce(
      (total, table) =>
        total + Math.min(table.normalChairCount, assignment.seatsPerTable),
      0,
    );
    const headSeats =
      zone === "interior" && !reservation.allowIndoorHeadSeatsAsLastResort
        ? 0
        : zoneTables.length === 1
          ? assignment.singleTableHeadSeats
          : assignment.groupHeadSeats;
    const configuredCapacity =
      zoneTables.length === 1
        ? assignment.singleTableCapacity
        : zoneTables.length * assignment.seatsPerTable +
          assignment.groupHeadSeats;
    return Math.min(normalSeats + headSeats, configuredCapacity);
  };
  if (
    reservation.maxGuests >
    Math.min(
      reservation.totalChairs,
      Math.max(
        maximumZoneCapacity("terraza"),
        maximumZoneCapacity("interior"),
      ),
    )
  ) {
    errors.push("maxGuestsExceedsPhysicalCapacity");
  }
  return errors;
}
