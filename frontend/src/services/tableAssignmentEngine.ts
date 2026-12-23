/** Implementación propia del frontend cubierta por esta documentación. */

import type {
  RestaurantTable,
  TableAssignment,
  TableAssignmentReason,
  TableAssignmentResult,
  TablePreference,
} from "../types/reservation.type";
import {
  DEFAULT_RESTAURANT_CONFIGURATION,
  getHeadSeatsLimit,
  getPhysicalTableCapacity,
} from "./reservationConfig.ts";
import type { RestaurantConfiguration } from "./reservationConfig.ts";

export { getHeadSeatsLimit, getPhysicalTableCapacity } from "./reservationConfig.ts";

/**
 * Describe el tipo o contrato TableAssignmentEngineInput utilizado por el frontend.
 */
export type TableAssignmentEngineInput = {
  tables?: readonly RestaurantTable[];
  freeTableIds: readonly number[];
  guestCount: number;
  preference: TablePreference;
  occupiedChairs?: number;
  configuration?: RestaurantConfiguration;
};

/**
 * Ejecuta la lógica de getTerraceRequiredTables en el flujo del frontend.
 */
export function getTerraceRequiredTables(
  guestCount: number,
  assignmentConfig = DEFAULT_RESTAURANT_CONFIGURATION.assignment,
  maxGuests = DEFAULT_RESTAURANT_CONFIGURATION.reservation.maxGuests,
): number {
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > maxGuests) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }
  if (guestCount <= assignmentConfig.singleTableCapacity) return 1;
  return Math.max(
    2,
    Math.ceil(
      (guestCount - assignmentConfig.groupHeadSeats) /
        assignmentConfig.seatsPerTable,
    ),
  );
}

/**
 * Ejecuta la lógica de getInteriorRequiredTables en el flujo del frontend.
 */
export function getInteriorRequiredTables(
  guestCount: number,
  assignmentConfig = DEFAULT_RESTAURANT_CONFIGURATION.assignment,
  maxGuests = DEFAULT_RESTAURANT_CONFIGURATION.reservation.maxGuests,
): number {
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > maxGuests) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }
  return Math.ceil(guestCount / assignmentConfig.seatsPerTable);
}

function combinations<T>(values: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (size > values.length) return [];
  const result: T[][] = [];

  /**
   * Ejecuta la lógica de visit( en el flujo del frontend.
   */
  function visit(start: number, current: T[]) {
    if (current.length === size) {
      result.push([...current]);
      return;
    }
    const remaining = size - current.length;
    for (let index = start; index <= values.length - remaining; index += 1) {
      current.push(values[index]);
      visit(index + 1, current);
      current.pop();
    }
  }

  visit(0, []);
  return result;
}

/**
 * Ejecuta la lógica de addUnique( en el flujo del frontend.
 */
function addUnique(candidates: TCandidateMap, candidate: readonly number[]) {
  const key = candidate.join(",");
  if (!candidates.has(key)) candidates.set(key, [...candidate]);
}

/**
 * Describe el tipo o contrato TCandidateMap utilizado por el frontend.
 */
type TCandidateMap = Map<string, number[]>;

function preferredTerraceSequence(
  origin: number | null,
  requiredTables: number,
  assignmentConfig: RestaurantConfiguration["assignment"] =
    DEFAULT_RESTAURANT_CONFIGURATION.assignment,
): readonly number[] | null {
  if (origin === 2) {
    return assignmentConfig.terraceOriginTwoSequences[
      requiredTables - 1
    ] ?? null;
  }
  if (origin === null || origin === 1) {
    return assignmentConfig.terracePreferredSequences[
      requiredTables - 1
    ] ?? null;
  }
  return assignmentConfig.terraceEightPersonPreferences[origin] ??
    null;
}

/**
 * Ejecuta la lógica de terraceCandidates( en el flujo del frontend.
 */
function terraceCandidates(
  freeTables: readonly RestaurantTable[],
  guestCount: number,
  origin: number | null,
  assignmentConfig: RestaurantConfiguration["assignment"] =
    DEFAULT_RESTAURANT_CONFIGURATION.assignment,
  maxGuests = DEFAULT_RESTAURANT_CONFIGURATION.reservation.maxGuests,
): number[][] {
  const requiredTables = getTerraceRequiredTables(
    guestCount,
    assignmentConfig,
    maxGuests,
  );
  const freeIds = new Set(freeTables.map((table) => table.id));
  const tablesById = new Map(freeTables.map((table) => [table.id, table]));
  const candidates: TCandidateMap = new Map();

  const candidateHasCapacity = (candidate: readonly number[]) => {
    const normalSeats = candidate.reduce(
      (total, tableId) =>
        total +
        Math.min(
          tablesById.get(tableId)?.normalChairCount ?? 0,
          assignmentConfig.seatsPerTable,
        ),
      0,
    );
    const headSeats = Math.max(0, guestCount - normalSeats);
    return (
      guestCount <= getPhysicalTableCapacity(candidate.length, assignmentConfig) &&
      guestCount <=
        normalSeats + getHeadSeatsLimit(candidate.length, assignmentConfig) &&
      headSeats <= getHeadSeatsLimit(candidate.length, assignmentConfig)
    );
  };

  const add = (candidate: readonly number[]) => {
    if (
      candidate.length !== requiredTables ||
      candidate.length !== new Set(candidate).size ||
      !candidateHasCapacity(candidate)
    ) {
      return;
    }
    if (!candidate.every((tableId) => freeIds.has(tableId))) return;
    if (origin !== null && !candidate.includes(origin)) return;
    addUnique(candidates, candidate);
  };

  if (guestCount <= assignmentConfig.singleTableCapacity) {
    if (origin !== null) {
      add([origin]);
    } else if (guestCount === 3) {
      for (const tableId of assignmentConfig.terraceThreePersonPriority) {
        if (freeIds.has(tableId)) add([tableId]);
      }
    } else {
      for (const tableId of assignmentConfig.terraceSmallTablePriority) {
        if (freeIds.has(tableId)) add([tableId]);
      }
    }
  } else {
    const preferred = preferredTerraceSequence(
      origin,
      requiredTables,
      assignmentConfig,
    );
    if (preferred) add(preferred);

    if (requiredTables === 3) {
      if (origin === null || origin === 1 || origin === 2) {
        if (origin !== null) {
          const originPair = origin === 2 ? [2, 1] : [1, 2];
          for (const alternative of assignmentConfig.terraceThreeTableAlternatives) {
            add([...originPair, alternative]);
          }
        }
      }
    }

    for (const candidate of combinations(
      freeTables.map((table) => table.id),
      requiredTables,
    )) {
      add(candidate);
    }
  }

  const ranked = [...candidates.values()];
  ranked.sort((first, second) => {
    const rankDifference =
      candidateRank(first, origin, requiredTables, guestCount, assignmentConfig) -
      candidateRank(second, origin, requiredTables, guestCount, assignmentConfig);
    if (rankDifference !== 0) return rankDifference;

    if (guestCount === 3) {
      const priority = assignmentConfig.terraceThreePersonPriority;
      const firstPriority = priority.indexOf(first[0] as 9);
      const secondPriority = priority.indexOf(second[0] as 9);
      if (firstPriority !== secondPriority) return firstPriority - secondPriority;
    } else if (guestCount <= 2) {
      const priority = assignmentConfig.terraceSmallTablePriority;
      const firstPriority = priority.indexOf(first[0] as 1);
      const secondPriority = priority.indexOf(second[0] as 1);
      if (firstPriority !== secondPriority) return firstPriority - secondPriority;
    }

    const firstPreferred = preferredTerraceSequence(
      origin,
      requiredTables,
      assignmentConfig,
    );
    const secondPreferred = firstPreferred;
    if (firstPreferred) {
      const firstExact = first.every((id, index) => id === firstPreferred[index]);
      const secondExact = second.every((id, index) => id === secondPreferred?.[index]);
      if (firstExact !== secondExact) return firstExact ? -1 : 1;
    }

    const firstPairCount = assignmentConfig.terracePairTables.reduce(
      (count, [a, b]) =>
        count + (first.includes(a) && first.includes(b) ? 1 : 0),
      0,
    );
    const secondPairCount = assignmentConfig.terracePairTables.reduce(
      (count, [a, b]) =>
        count + (second.includes(a) && second.includes(b) ? 1 : 0),
      0,
    );
    if (firstPairCount !== secondPairCount) {
      return secondPairCount - firstPairCount;
    }

    if (origin !== null) {
      const firstOriginIndex = first.indexOf(origin);
      const secondOriginIndex = second.indexOf(origin);
      if (firstOriginIndex !== secondOriginIndex) {
        return firstOriginIndex - secondOriginIndex;
      }
    }

    const firstSpan = Math.max(...first) - Math.min(...first);
    const secondSpan = Math.max(...second) - Math.min(...second);
    if (firstSpan !== secondSpan) return firstSpan - secondSpan;
    return compareTableIds(first, second);
  });

  if (ranked.length > 0) return ranked;

  for (
    let tableCount = requiredTables + 1;
    tableCount <= freeTables.length;
    tableCount += 1
  ) {
    const expanded = combinations(
      freeTables.map((table) => table.id),
      tableCount,
    ).filter(
      (candidate) =>
        (origin === null || candidate.includes(origin)) &&
        candidateHasCapacity(candidate),
    );
    if (expanded.length > 0) {
      expanded.sort(
        (first, second) =>
          candidateRank(
            first,
            origin,
            tableCount,
            guestCount,
            assignmentConfig,
          ) -
            candidateRank(
              second,
              origin,
              tableCount,
              guestCount,
              assignmentConfig,
            ) ||
          compareTableIds(first, second),
      );
      return expanded;
    }
  }

  return ranked;
}

/**
 * Ejecuta la lógica de compareTableIds( en el flujo del frontend.
 */
function compareTableIds(first: readonly number[], second: readonly number[]): number {
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

/**
 * Ejecuta la lógica de candidateRank( en el flujo del frontend.
 */
function candidateRank(
  candidate: readonly number[],
  origin: number | null,
  requiredTables: number,
  guestCount: number,
  assignmentConfig: RestaurantConfiguration["assignment"] =
    DEFAULT_RESTAURANT_CONFIGURATION.assignment,
): number {
  if (guestCount === 3) {
    const priorityIndex =
      assignmentConfig.terraceThreePersonPriority.indexOf(candidate[0]);
    return priorityIndex >= 0 ? priorityIndex : 100;
  }
  if (guestCount <= 2) {
    const priorityIndex =
      assignmentConfig.terraceSmallTablePriority.indexOf(candidate[0]);
    return priorityIndex >= 0 ? priorityIndex : 100;
  }

  const preferred = preferredTerraceSequence(
    origin,
    requiredTables,
    assignmentConfig,
  );
  if (preferred && preferred.length === candidate.length) {
    if (candidate.every((tableId, index) => tableId === preferred[index])) {
      return 0;
    }
  }

  if (requiredTables === 3) {
    const originPair = origin === 2 ? [2, 1] : [1, 2];
    const alternatives = assignmentConfig.terraceThreeTableAlternatives.map(
      (tableId) => [...originPair, tableId],
    );
    const alternativeIndex = alternatives.findIndex((sequence) =>
      sequence.every((tableId, index) => tableId === candidate[index]),
    );
    if (alternativeIndex >= 0) return alternativeIndex + 1;
  }

  return 100;
}

/**
 * Ejecuta la lógica de interiorCandidates( en el flujo del frontend.
 */
function interiorCandidates(
  freeTables: readonly RestaurantTable[],
  tableCount: number,
  origin: number | null,
  assignmentConfig: RestaurantConfiguration["assignment"],
): number[][] {
  const reverseOrder =
    origin !== null &&
    assignmentConfig.interiorReverseOrderOrigins.includes(origin);
  const configuredOrder = reverseOrder
    ? [...assignmentConfig.interiorTableOrder].reverse()
    : assignmentConfig.interiorTableOrder;
  const freeIds = configuredOrder.filter((tableId) =>
    freeTables.some((table) => table.id === tableId),
  );
  const orderIndex = new Map(
    configuredOrder.map((tableId, index) => [tableId, index]),
  );
  const candidates = combinations(freeIds, tableCount).filter(
    (candidate) => origin === null || candidate.includes(origin),
  );

  candidates.sort((first, second) => {
    const firstSorted = [...first].sort(
      (a, b) => orderIndex.get(a)! - orderIndex.get(b)!,
    );
    const secondSorted = [...second].sort(
      (a, b) => orderIndex.get(a)! - orderIndex.get(b)!,
    );
    const firstConsecutive = firstSorted.every(
      (tableId, index) =>
        index === 0 ||
        orderIndex.get(tableId)! === orderIndex.get(firstSorted[index - 1])! + 1,
    );
    const secondConsecutive = secondSorted.every(
      (tableId, index) =>
        index === 0 ||
        orderIndex.get(tableId)! === orderIndex.get(secondSorted[index - 1])! + 1,
    );
    if (firstConsecutive !== secondConsecutive) return firstConsecutive ? -1 : 1;
    if (origin !== null) {
      const firstOriginIndex = first.indexOf(origin);
      const secondOriginIndex = second.indexOf(origin);
      if (firstOriginIndex !== secondOriginIndex) {
        return firstOriginIndex - secondOriginIndex;
      }
    }
    return compareTableIds(firstSorted, secondSorted);
  });
  return candidates;
}

/**
 * Ejecuta la lógica de validateAssignment( en el flujo del frontend.
 */
function validateAssignment(
  tables: readonly RestaurantTable[],
  freeIds: ReadonlySet<number>,
  guestCount: number,
  tableIds: readonly number[],
  zone: "terraza" | "interior",
  preference: TablePreference,
  exceptional: boolean,
  occupiedChairs: number,
  totalChairs: number,
  assignmentConfig: RestaurantConfiguration["assignment"],
): TableAssignment | null {
  if (
    tableIds.length === 0 ||
    tableIds.length !== new Set(tableIds).size
  ) {
    return null;
  }
  if (!tableIds.every((tableId) => freeIds.has(tableId))) return null;

  const assignedTables = tableIds.map((tableId) =>
    tables.find((table) => table.id === tableId),
  );
  if (assignedTables.some((table) => table === undefined)) return null;
  if (assignedTables.some((table) => table?.zone !== zone)) return null;
  if (
    preference.kind === "specific" &&
    !tableIds.includes(preference.tableId)
  ) {
    return null;
  }
  if (preference.kind === "specific") {
    const selected = tables.find((table) => table.id === preference.tableId);
    if (selected?.zone !== zone) return null;
  }

  const normalSeatCount = assignedTables.reduce(
    (total, table) =>
      total +
      Math.min(table?.normalChairCount ?? 0, assignmentConfig.seatsPerTable),
    0,
  );
  if (zone === "interior" && !exceptional && guestCount > normalSeatCount) {
    return null;
  }
  const headSeatsUsed =
    zone === "interior" && !exceptional
      ? 0
      : Math.max(0, guestCount - normalSeatCount);
  if (headSeatsUsed > getHeadSeatsLimit(tableIds.length, assignmentConfig)) return null;
  if (guestCount > getPhysicalTableCapacity(tableIds.length, assignmentConfig)) return null;
  if (
    guestCount >
    normalSeatCount + getHeadSeatsLimit(tableIds.length, assignmentConfig)
  ) return null;
  if (occupiedChairs + guestCount > totalChairs) return null;

  if (exceptional && zone !== "interior") return null;

  return {
    zone,
    tableIds: [...tableIds],
    guestCount,
    requiredTables: tableIds.length,
    headSeatsUsed,
    isExceptional: exceptional,
    assignmentMode:
      preference.kind === "specific" ? "specific" : "automatic",
  };
}

/**
 * Ejecuta la lógica de failure( en el flujo del frontend.
 */
function failure(reason: TableAssignmentReason): TableAssignmentResult {
  return { assignment: null, reason };
}

/**
 * Ejecuta la lógica de getTableAssignmentResult en el flujo del frontend.
 */
export function getTableAssignmentResult(
  input: TableAssignmentEngineInput,
): TableAssignmentResult {
  const {
    tables: inputTables,
    freeTableIds,
    guestCount,
    preference,
    occupiedChairs = 0,
    configuration,
  } = input;
  const engineConfiguration =
    configuration ?? {
      ...DEFAULT_RESTAURANT_CONFIGURATION,
      tables: inputTables ?? DEFAULT_RESTAURANT_CONFIGURATION.tables,
    };
  const tables = engineConfiguration.tables;
  const assignmentConfig =
    engineConfiguration.assignment;
  const reservationConfig =
    engineConfiguration.reservation;

  if (
    !Array.isArray(tables) ||
    !Array.isArray(freeTableIds) ||
    !preference ||
    typeof preference !== "object" ||
    !(
      preference.kind === "automatic" ||
      (preference.kind === "specific" &&
        typeof preference.tableId === "number")
    )
  ) {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  if (
    preference.kind === "specific" &&
    (!Number.isInteger(preference.tableId) || preference.tableId < 1)
  ) {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  if (
    freeTableIds.some(
      (tableId) => !Number.isInteger(tableId) || tableId < 1,
    ) ||
    new Set(freeTableIds).size !== freeTableIds.length
  ) {
    return failure("NO_AVAILABLE_TABLES");
  }

  if (
    !Number.isInteger(occupiedChairs) ||
    occupiedChairs < 0 ||
    occupiedChairs > reservationConfig.totalChairs
  ) {
    return failure("INSUFFICIENT_CHAIRS");
  }

  if (
    !Number.isInteger(guestCount) ||
    guestCount < 1 ||
    guestCount > reservationConfig.maxGuests
  ) {
    return failure("INVALID_GUEST_COUNT");
  }
  if (occupiedChairs + guestCount > reservationConfig.totalChairs) {
    return failure("INSUFFICIENT_CHAIRS");
  }

  const free = new Set(freeTableIds);
  if (
    [...free].some(
      (tableId) =>
        !tables.some((table) => table.id === tableId),
    )
  ) {
    return failure("NO_AVAILABLE_TABLES");
  }
  const origin =
    preference.kind === "specific" ? preference.tableId : null;

  if (free.size === 0) {
    return failure(
      preference.kind === "specific"
        ? "REQUESTED_TABLE_UNAVAILABLE"
        : "NO_AVAILABLE_TABLES",
    );
  }

  if (origin !== null) {
    const selected = tables.find((table) => table.id === origin);
    if (!selected) return failure("REQUESTED_TABLE_UNAVAILABLE");
    if (!free.has(origin)) return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  const selected =
    origin === null
      ? null
      : tables.find((table) => table.id === origin) ?? null;

  if (preference.kind === "specific" && selected?.zone === "terraza") {
    const freeTerrace = tables.filter(
      (table) => table.zone === "terraza" && free.has(table.id),
    );
    const candidate = terraceCandidates(
      freeTerrace,
      guestCount,
      origin,
      assignmentConfig,
      reservationConfig.maxGuests,
    )[0];
    if (candidate) {
      const assignment = validateAssignment(
        tables,
        free,
        guestCount,
        candidate,
        "terraza",
        preference,
        false,
        occupiedChairs,
        reservationConfig.totalChairs,
        assignmentConfig,
      );
      if (assignment) return { assignment, reason: null };
    }
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  if (preference.kind === "automatic") {
    const freeTerrace = tables.filter(
      (table) => table.zone === "terraza" && free.has(table.id),
    );
    const terraceCandidate = terraceCandidates(
      freeTerrace,
      guestCount,
      null,
      assignmentConfig,
      reservationConfig.maxGuests,
    )[0];
    if (terraceCandidate) {
      const assignment = validateAssignment(
        tables,
        free,
        guestCount,
        terraceCandidate,
        "terraza",
        preference,
        false,
        occupiedChairs,
        reservationConfig.totalChairs,
        assignmentConfig,
      );
      if (assignment) return { assignment, reason: null };
    }
  }

  const conventionalRequired = getInteriorRequiredTables(
    guestCount,
    assignmentConfig,
    reservationConfig.maxGuests,
  );
  const freeInterior = tables.filter(
    (table) => table.zone === "interior" && free.has(table.id),
  );
  if (freeInterior.length >= conventionalRequired) {
    const candidates = interiorCandidates(
      freeInterior,
      conventionalRequired,
      preference.kind === "specific" && selected?.zone === "interior"
        ? origin
        : null,
      assignmentConfig,
    );
    for (const candidate of candidates) {
      const assignment = validateAssignment(
        tables,
        free,
        guestCount,
        candidate,
        "interior",
        preference,
        false,
        occupiedChairs,
        reservationConfig.totalChairs,
        assignmentConfig,
      );
      if (assignment) return { assignment, reason: null };
    }
  }

  if (
    preference.kind === "specific" &&
    selected?.zone === "interior"
  ) {
    const freeTerrace = tables.filter(
      (table) => table.zone === "terraza" && free.has(table.id),
    );
    const terraceCandidate = terraceCandidates(
      freeTerrace,
      guestCount,
      null,
      assignmentConfig,
      reservationConfig.maxGuests,
    )[0];
    if (terraceCandidate) {
      return failure("INDOOR_EXCEPTION_NOT_ALLOWED");
    }
  }

  if (
    reservationConfig.allowIndoorHeadSeatsAsLastResort &&
    conventionalRequired > 1
  ) {
    for (
      let tableCount = 1;
      tableCount < conventionalRequired;
      tableCount += 1
    ) {
      const headSeatsUsed =
        guestCount - tableCount * assignmentConfig.seatsPerTable;
      if (
        headSeatsUsed < 1 ||
        headSeatsUsed > getHeadSeatsLimit(tableCount, assignmentConfig) ||
        guestCount > getPhysicalTableCapacity(tableCount, assignmentConfig)
      ) {
        continue;
      }
      if (freeInterior.length < tableCount) continue;

      const candidates = interiorCandidates(
        freeInterior,
        tableCount,
        preference.kind === "specific" && selected?.zone === "interior"
          ? origin
          : null,
        assignmentConfig,
      );
      for (const candidate of candidates) {
        const assignment = validateAssignment(
          tables,
          free,
          guestCount,
          candidate,
          "interior",
          preference,
          true,
          occupiedChairs,
          reservationConfig.totalChairs,
          assignmentConfig,
        );
        if (assignment) return { assignment, reason: null };
      }
    }
  }

  if (preference.kind === "specific") {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }
  return failure("NO_VALID_COMBINATION");
}
