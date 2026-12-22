import type {
  ReservationZone,
  RestaurantTable,
} from "../types/reservation.type";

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
  tableCount: 20,
  tablesPerZone: 10,
  totalChairs: 42,
  maxSingleTableGuests: 3,
  allowIndoorHeadSeatsAsLastResort: true,
} as const;

export const TABLE_ASSIGNMENT_CONFIG = {
  terraceSmallTablePriority: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const,
  terraceThreePersonPriority: [9, 10, 1, 2, 3, 4, 5, 6, 7, 8] as const,
  terraceWallTables: [1, 3, 5, 7] as const,
  terraceCenterTables: [2, 4, 6, 8] as const,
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
  allowIndoorHeadSeatsAsLastResort:
    RESERVATION_CONFIG.allowIndoorHeadSeatsAsLastResort,
  // These are provisional distribution preferences, not physical constraints.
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
} as const;

export function getPhysicalTableCapacity(tableCount: number): number {
  if (!Number.isInteger(tableCount) || tableCount < 1 || tableCount > 10) {
    throw new RangeError("El número de mesas debe estar entre 1 y 10.");
  }
  return tableCount === 1 ? 3 : tableCount * 2 + 2;
}

export function getHeadSeatsLimit(tableCount: number): number {
  if (!Number.isInteger(tableCount) || tableCount < 1 || tableCount > 10) {
    throw new RangeError("El número de mesas debe estar entre 1 y 10.");
  }
  return tableCount === 1 ? 1 : 2;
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

export function validateRestaurantConfiguration(): string[] {
  const errors: string[] = [];
  if (RESTAURANT_TABLES.length !== RESERVATION_CONFIG.tableCount) {
    errors.push("tableCount");
  }
  if (new Set(RESTAURANT_TABLES.map((table) => table.id)).size !== RESTAURANT_TABLES.length) {
    errors.push("uniqueTableIds");
  }
  if (
    RESTAURANT_TABLES.filter((table) => table.zone === "terraza").length !==
      RESERVATION_CONFIG.tablesPerZone
  ) {
    errors.push("terrazaTableCount");
  }
  if (
    RESTAURANT_TABLES.filter((table) => table.zone === "interior").length !==
      RESERVATION_CONFIG.tablesPerZone
  ) {
    errors.push("interiorTableCount");
  }
  if (
    RESTAURANT_TABLES.reduce(
      (total, table) => total + table.normalChairCount,
      0,
    ) !== RESERVATION_CONFIG.totalChairs
  ) {
    errors.push("totalChairs");
  }
  for (const table of RESTAURANT_TABLES) {
    if (
      table.id >= 9 &&
      table.id <= 10 &&
      table.normalChairCount !== 3
    ) {
      errors.push(`table${table.id}ChairCount`);
    }
    if (
      (table.id < 9 || table.id > 10) &&
      table.normalChairCount !== 2
    ) {
      errors.push(`table${table.id}ChairCount`);
    }
  }
  for (const pair of TABLE_ASSIGNMENT_CONFIG.terracePairTables) {
    if (
      pair.some(
        (tableId) =>
          !RESTAURANT_TABLES.some((table) => table.id === tableId),
      )
    ) {
      errors.push("terracePairReference");
    }
  }
  if (
    RESERVATION_CONFIG.slotMinutes <= 0 ||
    RESERVATION_CONFIG.durationMinutes <= 0
  ) {
    errors.push("reservationIntervals");
  }
  for (const sequence of [
    ...TABLE_ASSIGNMENT_CONFIG.terracePreferredSequences,
    ...TABLE_ASSIGNMENT_CONFIG.terraceOriginTwoSequences,
  ]) {
    if (
      new Set(sequence).size !== sequence.length ||
      sequence.some(
        (tableId) =>
          !RESTAURANT_TABLES.some(
            (table) => table.id === tableId && table.zone === "terraza",
          ),
      )
    ) {
      errors.push("terraceSequence");
    }
  }
  for (const sequence of Object.values(
    TABLE_ASSIGNMENT_CONFIG.terraceEightPersonPreferences,
  )) {
    if (
      new Set(sequence).size !== sequence.length ||
      sequence.some(
        (tableId) =>
          !RESTAURANT_TABLES.some(
            (table) => table.id === tableId && table.zone === "terraza",
          ),
      )
    ) {
      errors.push("provisionalTerraceSequence");
    }
  }
  for (const time of [
    RESERVATION_CONFIG.openingTime,
    RESERVATION_CONFIG.latestStartTime,
    RESERVATION_CONFIG.closingTime,
  ]) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      errors.push("reservationTimeFormat");
    }
  }
  return errors;
}
