import type {
  RestaurantTable,
  ReservationZone,
  TableAssignmentReason,
  TableAssignmentResult,
  TablePreference,
} from "../types/reservation.type";
import { TABLE_ASSIGNMENT_CONFIG, RESERVATION_CONFIG } from "./reservationConfig.ts";

export type TableAssignmentEngineInput = {
  tables: readonly RestaurantTable[];
  freeTableIds: readonly number[];
  guestCount: number;
  preference: TablePreference;
  occupiedChairs?: number;
  allowIndoorHeadSeatsAsLastResort?: boolean;
};

function combinations<T>(values: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (size > values.length) return [];

  const result: T[][] = [];
  function visit(start: number, current: T[]) {
    if (current.length === size) {
      result.push([...current]);
      return;
    }
    for (let index = start; index <= values.length - (size - current.length); index += 1) {
      current.push(values[index]);
      visit(index + 1, current);
      current.pop();
    }
  }
  visit(0, []);
  return result;
}

function uniqueSorted(values: readonly number[]): number[] {
  return [...new Set(values)].sort((first, second) => first - second);
}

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

function getConfirmedTerraceSequence(origin: number, guestCount: number): readonly number[] | null {
  if (origin !== 1 && origin !== 2) return null;
  if (origin === 2) {
    if (guestCount >= 7 && guestCount <= 8) return [2, 1, 4];
    return null;
  }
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

function getOrderedZoneTables(
  tables: readonly RestaurantTable[],
  zone: ReservationZone,
  freeTableIds: ReadonlySet<number>,
  origin: number | null,
): RestaurantTable[] {
  const zoneTables = tables.filter(
    (table) => table.zone === zone && freeTableIds.has(table.id),
  );

  if (origin === null) return zoneTables;
  const selected = zoneTables.find((table) => table.id === origin);
  if (!selected) return zoneTables;
  if (zone === "interior") {
    if (origin >= 16) {
      return [
        selected,
        ...zoneTables
          .filter((table) => table.id !== origin)
          .sort((first, second) => second.id - first.id),
      ];
    }
  }
  return [selected, ...zoneTables.filter((table) => table.id !== origin)];
}

function candidateTableIds(
  orderedTables: readonly RestaurantTable[],
  size: number,
  origin: number | null,
): number[][] {
  if (origin !== null) {
    const originTable = orderedTables.find((table) => table.id === origin);
    if (!originTable) return [];
  }
  return combinations(
    orderedTables.map((table) => table.id),
    size,
  );
}

function terraceSmallCandidateIds(
  zoneTables: readonly RestaurantTable[],
  guestCount: number,
  origin: number | null,
): number[][] {
  if (guestCount === 3) {
    const preferred = [origin, 9, 10, 1, 2, 3, 4, 5, 6, 7, 8]
      .filter((id): id is number => id !== null)
      .filter((id, index, ids) => ids.indexOf(id) === index);
    return preferred
      .filter((id) => zoneTables.some((table) => table.id === id))
      .map((id) => [id]);
  }

  const preferred = origin !== null
    ? [origin, ...TABLE_ASSIGNMENT_CONFIG.terraceWallTables, ...TABLE_ASSIGNMENT_CONFIG.terraceCenterTables]
    : [...TABLE_ASSIGNMENT_CONFIG.terraceWallTables, ...TABLE_ASSIGNMENT_CONFIG.terraceCenterTables];
  return uniqueSorted(preferred)
    .filter((id) => zoneTables.some((table) => table.id === id))
    .map((id) => [id]);
}

function isAvailableSequence(sequence: readonly number[], freeTableIds: ReadonlySet<number>): boolean {
  return sequence.every((tableId) => freeTableIds.has(tableId));
}

function scoreTerraceCandidate(
  tableIds: readonly number[],
  guestCount: number,
  origin: number | null,
): number {
  let score = 1000;
  if (guestCount === 3 && tableIds.length === 1) {
    if (tableIds[0] === 9) score -= 100;
    if (tableIds[0] === 10) score -= 90;
  }
  if (origin !== null) {
    const confirmed = getConfirmedTerraceSequence(origin, guestCount);
    if (confirmed && confirmed.join(",") === tableIds.join(",")) score -= 500;
    if (guestCount === 8) {
      const preferred = TABLE_ASSIGNMENT_CONFIG.terraceEightPersonPreferences[origin];
      if (preferred && preferred.join(",") === tableIds.join(",")) score -= 400;
      if (origin === 1 && tableIds.join(",") === "1,2,6") score -= 350;
    }
  }

  const pairCount = TABLE_ASSIGNMENT_CONFIG.terracePairTables.filter(
    ([first, second]) => tableIds.includes(first) && tableIds.includes(second),
  ).length;
  score -= pairCount * 20;

  const wallCount = tableIds.filter((id) =>
    TABLE_ASSIGNMENT_CONFIG.terraceWallTables.includes(id as 1 | 3 | 5 | 7),
  ).length;
  score -= wallCount * 5;

  const startsWithOrigin = origin !== null && tableIds[0] === origin;
  if (startsWithOrigin) score -= 10;
  return score;
}

function scoreInteriorCandidate(
  tableIds: readonly number[],
  origin: number | null,
  exceptional: boolean,
): number {
  if (exceptional) return 5000;
  let score = 100;
  const sorted = [...tableIds].sort((first, second) => first - second);
  const consecutive = sorted.every(
    (tableId, index) => index === 0 || tableId === sorted[index - 1] + 1,
  );
  if (consecutive) score -= 40;
  if (origin !== null) {
    const originIndex = tableIds.indexOf(origin);
    if (originIndex === 0) score -= 30;
  }
  const span = sorted.at(-1)! - sorted[0];
  score += span;
  return score;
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

  if (
    origin !== null &&
    !tables.some((table) => table.id === origin)
  ) {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }
  if (origin !== null && !free.has(origin)) {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }

  const selectedZone =
    preference.kind === "specific"
      ? tables.find((table) => table.id === origin)?.zone
      : null;
  const zones: readonly ReservationZone[] =
    selectedZone ? [selectedZone] : ["terraza", "interior"];

  for (const zone of zones) {
    if (zone === "terraza") {
      const requiredTables = getTerraceRequiredTables(guestCount);
      const zoneTables = tables.filter(
        (table) => table.zone === zone && free.has(table.id),
      );
      if (zoneTables.length < requiredTables) continue;

      let candidates: number[][];
      if (guestCount <= 3) {
        candidates = terraceSmallCandidateIds(zoneTables, guestCount, origin);
      } else {
        candidates = [];
        if (origin !== null) {
          const confirmed = getConfirmedTerraceSequence(origin, guestCount);
          if (confirmed) candidates.push([...confirmed]);
          if (guestCount === 8) {
            const preferred =
              TABLE_ASSIGNMENT_CONFIG.terraceEightPersonPreferences[origin];
            if (preferred) candidates.push([...preferred]);
            if (origin === 1) candidates.push([1, 2, 6]);
          }
        } else if (guestCount === 3) {
          candidates = [[9], [10], ...zoneTables.map((table) => [table.id])];
        } else if (guestCount >= 21) {
          candidates = [[1, 2, 4, 3, 6, 5, 8, 7, 9, 10]];
        } else if (guestCount >= 19) {
          candidates = [[1, 2, 4, 3, 6, 5, 8, 7, 9]];
        } else if (guestCount >= 17) {
          candidates = [[1, 2, 4, 3, 6, 5, 8, 7]];
        } else if (guestCount >= 15) {
          candidates = [[1, 2, 4, 3, 6, 5, 8]];
        }
        candidates.push(
          ...candidateTableIds(
            getOrderedZoneTables(tables, zone, free, origin),
            requiredTables,
            origin,
          ),
        );
      }

      const valid = candidates
        .filter(
          (candidate) =>
            candidate.length === requiredTables &&
            (origin === null || candidate.includes(origin)) &&
            isAvailableSequence(candidate, free),
        )
        .filter((candidate, index, candidatesArray) =>
          candidatesArray.findIndex(
            (other) => other.join(",") === candidate.join(","),
          ) === index,
        )
        .sort(
          (first, second) =>
            scoreTerraceCandidate(first, guestCount, origin) -
            scoreTerraceCandidate(second, guestCount, origin),
        );

      if (valid[0]) {
        const requiredTables = valid[0].length;
        const headSeatsUsed =
          requiredTables === 1
            ? Math.max(0, guestCount - 2)
            : Math.max(0, guestCount - requiredTables * 2);
        return {
          assignment: {
            zone,
            tableIds: valid[0],
            guestCount,
            requiredTables,
            headSeatsUsed,
            isExceptional: false,
            assignmentMode:
              preference.kind === "specific" ? "specific" : "automatic",
          },
          reason: null,
        };
      }
    } else {
      const conventionalRequired = getInteriorRequiredTables(guestCount);
      const zoneTables = tables.filter(
        (table) => table.zone === zone && free.has(table.id),
      );
      if (zoneTables.length >= conventionalRequired) {
        const ordered = getOrderedZoneTables(tables, zone, free, origin);
        const candidates = candidateTableIds(
          ordered,
          conventionalRequired,
          origin,
        );
        const valid = candidates
          .filter(
            (candidate) =>
              (origin === null || candidate.includes(origin)) &&
              isAvailableSequence(candidate, free),
          )
          .sort(
            (first, second) =>
              scoreInteriorCandidate(first, origin, false) -
              scoreInteriorCandidate(second, origin, false),
          );
        if (valid[0]) {
          return {
            assignment: {
              zone,
              tableIds: valid[0],
              guestCount,
              requiredTables: conventionalRequired,
              headSeatsUsed: 0,
              isExceptional: false,
              assignmentMode:
                preference.kind === "specific" ? "specific" : "automatic",
            },
            reason: null,
          };
        }
      }

      if (
        allowIndoorHeadSeatsAsLastResort &&
        zoneTables.length < conventionalRequired
      ) {
        for (let requiredTables = 2; requiredTables <= 10; requiredTables += 1) {
          if (zoneTables.length < requiredTables) continue;
          if (requiredTables >= conventionalRequired) continue;
          const headSeatsUsed = guestCount - requiredTables * 2;
          if (
            headSeatsUsed < 1 ||
            headSeatsUsed > requiredTables
          ) continue;
          const candidates = candidateTableIds(
            getOrderedZoneTables(tables, zone, free, origin),
            requiredTables,
            origin,
          ).filter(
            (candidate) =>
              (origin === null || candidate.includes(origin)) &&
              isAvailableSequence(candidate, free),
          ).sort(
            (first, second) =>
              scoreInteriorCandidate(first, origin, true) -
              scoreInteriorCandidate(second, origin, true),
          );
          if (candidates[0]) {
            return {
              assignment: {
                zone,
                tableIds: candidates[0],
                guestCount,
                requiredTables,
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
    }
  }

  if (origin !== null) return failure("REQUESTED_TABLE_UNAVAILABLE");
  return failure("NO_VALID_COMBINATION");
}
