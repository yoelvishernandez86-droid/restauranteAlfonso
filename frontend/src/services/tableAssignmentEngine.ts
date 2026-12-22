import type {
  RestaurantTable,
  TableAssignmentReason,
  TableAssignmentResult,
  TablePreference,
} from "../types/reservation.type";
import {
  TABLE_ASSIGNMENT_CONFIG,
  RESERVATION_CONFIG,
  getPhysicalTableCapacity,
  getHeadSeatsLimit,
} from "./reservationConfig.ts";

export { getPhysicalTableCapacity, getHeadSeatsLimit } from "./reservationConfig.ts";

export type TableAssignmentEngineInput = {
  tables: readonly RestaurantTable[];
  freeTableIds: readonly number[];
  guestCount: number;
  preference: TablePreference;
  occupiedChairs?: number;
  allowIndoorHeadSeatsAsLastResort?: boolean;
};

export function getTerraceRequiredTables(guestCount: number): number {
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 22) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }
  if (guestCount <= 3) return 1;
  if (guestCount <= 6) return 2;
  return Math.ceil((guestCount - 2) / 2);
}

export function getInteriorRequiredTables(guestCount: number): number {
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 22) {
    throw new RangeError("El número de comensales está fuera del rango permitido.");
  }
  return Math.ceil(guestCount / 2);
}

function combinations<T>(values: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (size > values.length) return [];
  const result: T[][] = [];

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

function confirmedSequence(origin: number, guestCount: number): readonly number[] | null {
  if (origin === 2) {
    if (guestCount >= 7 && guestCount <= 8) return [2, 1, 4];
    return null;
  }
  if (origin !== 1) return null;
  if (guestCount <= 3) return [1];
  if (guestCount <= 6) return [1, 2];
  if (guestCount <= 8) return [1, 2, 4];
  if (guestCount <= 10) return [1, 2, 4, 3];
  if (guestCount <= 12) return [1, 2, 4, 3, 6];
  if (guestCount <= 14) return [1, 2, 4, 3, 6, 5];
  if (guestCount <= 16) return [1, 2, 4, 3, 6, 5, 8];
  if (guestCount <= 18) return [1, 2, 4, 3, 6, 5, 8, 7];
  if (guestCount <= 20) return [1, 2, 4, 3, 6, 5, 8, 7, 9];
  return [1, 2, 4, 3, 6, 5, 8, 7, 9, 10];
}

function terraceCandidates(
  freeTables: readonly RestaurantTable[],
  guestCount: number,
  origin: number | null,
): number[][] {
  const requiredTables = getTerraceRequiredTables(guestCount);
  const freeIds = new Set(freeTables.map((table) => table.id));
  const candidates: number[][] = [];
  const seen = new Set<string>();
  const add = (candidate: readonly number[]) => {
    if (
      candidate.length === requiredTables &&
      candidate.every((tableId) => freeIds.has(tableId)) &&
      (origin === null || candidate.includes(origin)) &&
      candidate.length === new Set(candidate).size &&
      guestCount <= getPhysicalTableCapacity(candidate.length)
    ) {
      const key = candidate.join(",");
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push([...candidate]);
      }
    }
  };

  if (guestCount <= 3) {
    if (origin !== null) {
      add([origin]);
    } else if (guestCount === 3) {
      for (const tableId of TABLE_ASSIGNMENT_CONFIG.terraceThreePersonPriority) {
        if (freeIds.has(tableId)) add([tableId]);
      }
    } else {
      for (const tableId of TABLE_ASSIGNMENT_CONFIG.terraceSmallTablePriority) {
        if (freeIds.has(tableId)) add([tableId]);
      }
    }
  } else {
    if (origin !== null) {
      const confirmed = confirmedSequence(origin, guestCount);
      if (confirmed) add(confirmed);

      if (requiredTables === 3) {
        if (origin === 1 && !freeIds.has(4) && freeIds.has(2) && freeIds.has(6)) {
          add([1, 2, 6]);
        }
        const preferred =
          TABLE_ASSIGNMENT_CONFIG.terraceEightPersonPreferences[origin];
        if (preferred) add(preferred);
      }
    } else {
      if (requiredTables === 3) add([1, 2, 4]);
      if (guestCount === 7 || guestCount === 8) add([1, 2, 4]);
      if (guestCount <= 16) {
        if (guestCount <= 16 && guestCount >= 15) add([1, 2, 4, 3, 6, 5, 8]);
      } else if (guestCount <= 18) {
        add([1, 2, 4, 3, 6, 5, 8, 7]);
      } else if (guestCount <= 20) {
        add([1, 2, 4, 3, 6, 5, 8, 7, 9]);
      } else {
        add([1, 2, 4, 3, 6, 5, 8, 7, 9, 10]);
      }
    }

    const orderedIds = freeTables.map((table) => table.id);
    for (const candidate of combinations(orderedIds, requiredTables)) {
      if (origin === null || candidate.includes(origin)) add(candidate);
    }
  }

  if (guestCount <= 3) return candidates;

  candidates.sort((first, second) => {
    const preferredFullSequence =
      guestCount >= 21
        ? "1,2,4,3,6,5,8,7,9,10"
        : guestCount >= 19
          ? "1,2,4,3,6,5,8,7,9"
          : guestCount >= 17
            ? "1,2,4,3,6,5,8,7"
            : guestCount >= 15
              ? "1,2,4,3,6,5,8"
              : null;
    if (preferredFullSequence) {
      if (first.join(",") === preferredFullSequence) return -1;
      if (second.join(",") === preferredFullSequence) return 1;
    }
    const firstKey = origin === null ? "" : confirmedSequence(origin, guestCount)?.join(",");
    if (firstKey && first.join(",") === firstKey) return -1;
    const secondKey = origin === null ? "" : confirmedSequence(origin, guestCount)?.join(",");
    if (secondKey && second.join(",") === secondKey) return 1;

    if (origin === null && guestCount === 7 || guestCount === 8) {
      if (first.join(",") === "1,2,4") return -1;
      if (second.join(",") === "1,2,4") return 1;
    }

    if (requiredTables === 3 && origin === 1) {
      if (freeIds.has(4) === false) {
        if (first.join(",") === "1,2,6") return -1;
        if (second.join(",") === "1,2,6") return 1;
      }
    }

    const pairScore = (candidate: readonly number[]) =>
      TABLE_ASSIGNMENT_CONFIG.terracePairTables.reduce(
        (score, [firstId, secondId]) =>
          score +
          (candidate.includes(firstId) && candidate.includes(secondId) ? 10 : 0),
        0,
      );
    const pairDifference = pairScore(second) - pairScore(first);
    if (pairDifference !== 0) return pairDifference;

    const movementScore = (candidate: readonly number[]) => {
      if (origin === null) return candidate.join(",");
      const originIndex = candidate.indexOf(origin);
      return originIndex + candidate.join("");
    };
    return movementScore(first).toString().localeCompare(movementScore(second).toString());
  });

  return candidates;
}

function interiorCandidates(
  freeTables: readonly RestaurantTable[],
  tableCount: number,
  origin: number | null,
): number[][] {
  const orderedIds = [...freeTables]
    .sort((first, second) =>
      origin !== null && origin >= 16
        ? second.id - first.id
        : first.id - second.id,
    )
    .map((table) => table.id);
  const candidates: number[][] = [];
  for (const candidate of combinations(orderedIds, tableCount)) {
    if (origin === null || candidate.includes(origin)) {
      candidates.push(candidate);
    }
  }

  candidates.sort((first, second) => {
    const firstSorted = [...first].sort((a, b) => a - b);
    const secondSorted = [...second].sort((a, b) => a - b);
    const firstConsecutive = firstSorted.every(
      (tableId, index) => index === 0 || tableId === firstSorted[index - 1] + 1,
    );
    const secondConsecutive = secondSorted.every(
      (tableId, index) => index === 0 || tableId === secondSorted[index - 1] + 1,
    );
    if (firstConsecutive !== secondConsecutive) return firstConsecutive ? -1 : 1;
    if (origin !== null) {
      const firstDistance = first.indexOf(origin);
      const secondDistance = second.indexOf(origin);
      if (firstDistance !== secondDistance) return firstDistance - secondDistance;
    }
    return firstSorted.join(",").localeCompare(secondSorted.join(","));
  });
  return candidates;
}

function terraceSolution(
  tables: readonly RestaurantTable[],
  free: ReadonlySet<number>,
  guestCount: number,
  origin: number | null,
): number[] | null {
  const freeTables = tables.filter(
    (table) => table.zone === "terraza" && free.has(table.id),
  );
  return terraceCandidates(freeTables, guestCount, origin)[0] ?? null;
}

function conventionalInteriorSolution(
  tables: readonly RestaurantTable[],
  free: ReadonlySet<number>,
  guestCount: number,
  origin: number | null,
): number[] | null {
  const requiredTables = getInteriorRequiredTables(guestCount);
  const freeInterior = tables.filter(
    (table) => table.zone === "interior" && free.has(table.id),
  );
  if (freeInterior.length < requiredTables) return null;
  return interiorCandidates(freeInterior, requiredTables, origin)[0] ?? null;
}

function failure(reason: TableAssignmentReason): TableAssignmentResult {
  return { assignment: null, reason };
}

export function getTableAssignmentResult(
  input: TableAssignmentEngineInput,
): TableAssignmentResult {
  const {
    tables,
    freeTableIds,
    guestCount,
    preference,
    occupiedChairs = 0,
    allowIndoorHeadSeatsAsLastResort =
      TABLE_ASSIGNMENT_CONFIG.allowIndoorHeadSeatsAsLastResort,
  } = input;

  if (
    !Number.isInteger(guestCount) ||
    guestCount < 1 ||
    guestCount > RESERVATION_CONFIG.maxGuests
  ) {
    return failure("INVALID_GUEST_COUNT");
  }
  if (occupiedChairs + guestCount > RESERVATION_CONFIG.totalChairs) {
    return failure("INSUFFICIENT_CHAIRS");
  }

  const free = new Set(freeTableIds);
  const origin =
    preference.kind === "specific" ? preference.tableId : null;

  if (origin !== null) {
    const selected = tables.find((table) => table.id === origin);
    if (!selected) return failure("REQUESTED_TABLE_UNAVAILABLE");
    if (!free.has(origin)) return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  const selectedTable =
    origin === null
      ? null
      : tables.find((table) => table.id === origin) ?? null;
  const terraceTableIds = terraceSolution(
    tables,
    free,
    guestCount,
    preference.kind === "specific" &&
      selectedTable?.zone === "terraza"
      ? origin
      : null,
  );

  if (preference.kind === "automatic") {
    if (terraceTableIds) {
      return {
        assignment: {
          zone: "terraza",
          tableIds: terraceTableIds,
          guestCount,
          requiredTables: terraceTableIds.length,
          headSeatsUsed:
            terraceTableIds.length === 1
              ? Math.max(0, guestCount - 2)
              : Math.max(0, guestCount - terraceTableIds.length * 2),
          isExceptional: false,
          assignmentMode: "automatic",
        },
        reason: null,
      };
    }
  } else if (selectedTable?.zone === "terraza") {
    if (terraceTableIds) {
      return {
        assignment: {
          zone: "terraza",
          tableIds: terraceTableIds,
          guestCount,
          requiredTables: terraceTableIds.length,
          headSeatsUsed:
            terraceTableIds.length === 1
              ? Math.max(0, guestCount - 2)
              : Math.max(0, guestCount - terraceTableIds.length * 2),
          isExceptional: false,
          assignmentMode: "specific",
        },
        reason: null,
      };
    }
  }

  const conventionalInterior = conventionalInteriorSolution(
    tables,
    free,
    guestCount,
    preference.kind === "specific" &&
      selectedTable?.zone === "interior"
      ? origin
      : null,
  );

  if (conventionalInterior) {
    if (
      preference.kind === "specific" &&
      selectedTable?.zone === "interior"
    ) {
      return {
        assignment: {
          zone: "interior",
          tableIds: conventionalInterior,
          guestCount,
          requiredTables: conventionalInterior.length,
          headSeatsUsed: 0,
          isExceptional: false,
          assignmentMode: "specific",
        },
        reason: null,
      };
    }
    if (preference.kind === "automatic") {
      return {
        assignment: {
          zone: "interior",
          tableIds: conventionalInterior,
          guestCount,
          requiredTables: conventionalInterior.length,
          headSeatsUsed: 0,
          isExceptional: false,
          assignmentMode: "automatic",
        },
        reason: null,
      };
    }
  }

  if (selectedTable?.zone === "interior" && terraceTableIds) {
    return failure("INDOOR_EXCEPTION_NOT_ALLOWED");
  }

  if (allowIndoorHeadSeatsAsLastResort) {
    const conventionalRequired = getInteriorRequiredTables(guestCount);
    const freeInterior = tables.filter(
      (table) => table.zone === "interior" && free.has(table.id),
    );
    if (
      preference.kind === "specific" &&
      selectedTable?.zone === "interior"
    ) {
      if (terraceTableIds || conventionalInterior) {
        return failure("INDOOR_EXCEPTION_NOT_ALLOWED");
      }
    }
    if (
      terraceTableIds ||
      conventionalInterior
    ) {
      return preference.kind === "specific"
        ? failure("INDOOR_EXCEPTION_NOT_ALLOWED")
        : failure("NO_VALID_COMBINATION");
    }

    for (
      let tableCount = 1;
      tableCount < conventionalRequired;
      tableCount += 1
    ) {
      if (freeInterior.length < tableCount) continue;
      const headSeatsUsed = guestCount - tableCount * 2;
      if (
        headSeatsUsed < 1 ||
        headSeatsUsed > getHeadSeatsLimit(tableCount) ||
        guestCount > getPhysicalTableCapacity(tableCount)
      ) continue;
      const candidates = interiorCandidates(
        freeInterior,
        tableCount,
        preference.kind === "specific" &&
          selectedTable?.zone === "interior"
          ? origin
          : null,
      );
      if (candidates[0]) {
        return {
          assignment: {
            zone: "interior",
            tableIds: candidates[0],
            guestCount,
            requiredTables: tableCount,
            headSeatsUsed,
            isExceptional: true,
            assignmentMode:
              preference.kind === "specific" ? "specific" : "automatic",
          },
          reason: null,
        };
      }
    }
  }

  if (origin !== null) return failure("REQUESTED_TABLE_UNAVAILABLE");
  return failure("NO_VALID_COMBINATION");
}
