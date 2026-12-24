/**
 * Resuelve el reparto físico de un grupo sobre un inventario de mesas ya libres.
 * El servicio calcula previamente tiempo, solapamientos, cupo y sillas ocupadas;
 * este módulo puro aplica capacidades, preferencias y restricciones de una sola zona.
 * En automático busca terraza, después interior convencional y finalmente cabeceras
 * interiores permitidas como último recurso, con desempates deterministas.
 * La configuración inyectada decide recursos y prioridades; las coordenadas del
 * plano no imponen una condición geométrica de adyacencia en estas combinaciones.
 */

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
 * Contexto físico de una solicitud, independiente de fecha, hora y datos de contacto.
 * El llamador debe haber calculado las mesas libres durante todo el intervalo.
 */
export type TableAssignmentEngineInput = {
  /** Inventario alternativo; se ignora si se proporciona configuration completa. */
  tables?: readonly RestaurantTable[];
  /** Identificadores únicos y conocidos que pueden formar parte de la asignación. */
  freeTableIds: readonly number[];
  guestCount: number;
  preference: TablePreference;
  /** Sillas ya ocupadas simultáneamente; por defecto, cero. */
  occupiedChairs?: number;
  /** Fuente preferente de inventario, capacidades, prioridades y límites. */
  configuration?: RestaurantConfiguration;
};

/**
 * Calcula el mínimo teórico de mesas de terraza contando cabeceras del conjunto.
 * No considera el inventario concreto: una mesa con menos sillas puede exigir ampliar.
 * @param guestCount - Número entero de personas del grupo.
 * @param assignmentConfig - Asientos y cabeceras disponibles por distribución.
 * @param maxGuests - Máximo operativo de personas permitido, inicial si se omite.
 * @returns Una mesa si basta su capacidad individual; en otro caso, al menos dos.
 * @throws {RangeError} Si guestCount está fuera del rango entero permitido.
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
 * Obtiene el mínimo teórico interior sin cabeceras, suponiendo seatsPerTable por mesa.
 * El inventario con menos sillas habituales puede exigir agrupaciones mayores.
 * @param guestCount - Número entero de personas del grupo.
 * @param assignmentConfig - Configuración que define los asientos normales por mesa.
 * @param maxGuests - Límite operativo del grupo, inicial si se omite.
 * @returns Redondeo al alza del grupo dividido entre los asientos normales por mesa.
 * @throws {RangeError} Si guestCount está fuera del rango entero permitido.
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

/**
 * Enumera subconjuntos de tamaño fijo conservando el orden de entrada, sin permutarlos.
 * @param values - Elementos candidatos, que no se modifican.
 * @param size - Número de elementos por combinación; cero produce el conjunto vacío.
 * @returns Combinaciones nuevas; [] si se piden más elementos de los disponibles.
 */
function combinations<T>(values: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (size > values.length) return [];
  const result: T[][] = [];

  /**
   * Completa una combinación por retroceso y copia las soluciones en result.
   * @param start - Primer índice que puede añadirse sin repetir elementos previos.
   * @param current - Pila temporal que se amplía y restaura antes de volver.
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
 * Inserta una secuencia solo si su orden exacto no se había propuesto antes.
 * @param candidates - Mapa acumulador que se modifica durante la búsqueda local.
 * @param candidate - Identificadores que se copian para conservar la secuencia.
 */
function addUnique(candidates: TCandidateMap, candidate: readonly number[]) {
  const key = candidate.join(",");
  if (!candidates.has(key)) candidates.set(key, [...candidate]);
}

/**
 * Candidatos locales indexados por sus IDs ordenados y separados por comas.
 * Dos permutaciones de las mismas mesas tienen claves distintas deliberadamente.
 */
type TCandidateMap = Map<string, number[]>;

/**
 * Consulta la secuencia preferida según origen y tamaño de agrupación.
 * @param origin - Mesa exigida; null equivale a selección automática.
 * @param requiredTables - Tamaño que indexa las secuencias de origen 1 o 2.
 * @param assignmentConfig - Listas de prioridades configuradas para terraza.
 * @returns Secuencia configurada o null; el llamador debe comprobar su tamaño y libertad.
 */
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
 * Construye y ordena agrupaciones de terraza que satisfacen capacidad y preferencia.
 * Prueba el mínimo teórico, favorece secuencias y parejas habituales y, solo si no
 * encuentra ninguna, amplía el número de mesas para inventarios con menos sillas.
 * @param freeTables - Mesas libres de terraza durante todo el intervalo solicitado.
 * @param guestCount - Tamaño válido del grupo que ocupará la agrupación.
 * @param origin - Mesa que debe incluirse, o null en la elección automática.
 * @param assignmentConfig - Capacidades y listas de prioridad de la configuración.
 * @param maxGuests - Límite de personas que valida el cálculo mínimo de mesas.
 * @returns Candidatos nuevos en orden de preferencia, o [] si no existe combinación.
 * @throws {RangeError} Si guestCount no cumple el rango permitido.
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

  /**
   * Contrasta un candidato con sus sillas reales y los topes de asientos y cabeceras.
   * @param candidate - IDs de mesas que se desea agrupar.
   * @returns true si todos los comensales caben con la distribución configurada.
   */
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

  /**
   * Incorpora al mapa una secuencia mínima, libre y compatible con la mesa exigida.
   * @param candidate - Propuesta que se descartará si repite mesas o no tiene capacidad.
   */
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

    // Las preferencias no restringen la búsqueda: también se consideran otros subconjuntos.
    for (const candidate of combinations(
      freeTables.map((table) => table.id),
      requiredTables,
    )) {
      add(candidate);
    }
  }

  const ranked = [...candidates.values()];
  // Tras el rango principal: prioridad pequeña, secuencia exacta, parejas, origen y amplitud.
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

    // La amplitud usa numeración de mesas como desempate, no sus coordenadas en el plano.
    const firstSpan = Math.max(...first) - Math.min(...first);
    const secondSpan = Math.max(...second) - Math.min(...second);
    if (firstSpan !== secondSpan) return firstSpan - secondSpan;
    return compareTableIds(first, second);
  });

  if (ranked.length > 0) return ranked;

  // La capacidad teórica puede fallar con sillas personalizadas: añadir mesas evita un falso rechazo.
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
 * Desempata secuencias comparando sus IDs numéricamente de izquierda a derecha.
 * @param first - Primera secuencia, sin reordenarla ni modificarla.
 * @param second - Segunda secuencia con la que se compara.
 * @returns Diferencia del primer ID distinto o de longitudes si comparten el prefijo.
 */
function compareTableIds(first: readonly number[], second: readonly number[]): number {
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

/**
 * Asigna el rango principal de terraza antes de aplicar desempates adicionales.
 * Para grupos pequeños usa la posición en su prioridad; las secuencias preferidas
 * reciben cero y las alternativas de tres mesas, índices desde uno. 100 es residual.
 * @param candidate - Secuencia concreta cuyo orden también forma parte de la preferencia.
 * @param origin - Mesa exigida, o null para asignación automática.
 * @param requiredTables - Tamaño de agrupación que selecciona la preferencia configurada.
 * @param guestCount - Tamaño del grupo, que decide entre prioridad pequeña o agrupación.
 * @param assignmentConfig - Listas de orden y alternativas del restaurante.
 * @returns Rango numérico; los valores menores se intentan primero.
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
 * Enumera agrupaciones interiores de tamaño fijo siguiendo el recorrido configurado.
 * Favorece posiciones consecutivas del recorrido, no necesariamente IDs consecutivos;
 * el origen puede invertirlo y debe estar incluido si el cliente lo ha exigido.
 * @param freeTables - Inventario interior libre para la solicitud.
 * @param tableCount - Cantidad exacta de mesas a agrupar en esta búsqueda.
 * @param origin - Mesa obligatoria, o null si puede elegirse cualquier agrupación.
 * @param assignmentConfig - Recorrido interior y orígenes que lo invierten.
 * @returns Combinaciones ordenadas, o [] si no hay suficientes mesas compatibles.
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
 * Revalida una propuesta antes de convertirla en resultado público del motor.
 * Exige mesas libres, únicas y de la misma zona, la mesa específica si existe,
 * capacidad normal o excepcional compatible y sillas globales suficientes.
 * @param tables - Inventario completo para resolver cada identificador.
 * @param freeIds - Mesas libres durante el intervalo ya evaluado por el llamador.
 * @param guestCount - Personas que deben sentarse en la agrupación.
 * @param tableIds - Secuencia candidata que se copiará al resultado.
 * @param zone - Única zona permitida para todas las mesas del candidato.
 * @param preference - Elección automática o mesa obligatoria del cliente.
 * @param exceptional - Indica si se permiten cabeceras interiores en esta propuesta.
 * @param occupiedChairs - Sillas ocupadas por otros grupos en el contexto consultado.
 * @param totalChairs - Stock global compartido entre ambas zonas.
 * @param assignmentConfig - Límites físicos de asientos y cabeceras.
 * @returns Asignación sin efectos sobre recursos, o null si incumple una restricción.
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
 * Construye la rama de rechazo del contrato sin adjuntar una asignación parcial.
 * @param reason - Motivo elegido por la comprobación que falló.
 * @returns Resultado discriminado con assignment: null y el motivo recibido.
 */
function failure(reason: TableAssignmentReason): TableAssignmentResult {
  return { assignment: null, reason };
}

/**
 * Decide una asignación física determinista o explica por qué no puede producirla.
 * Una mesa específica debe mantenerse en su zona. En automático se prefiere terraza;
 * el interior amplía desde el mínimo teórico hasta encontrar capacidad normal real.
 * Solo tras agotar esos tamaños permite cabeceras reales como último recurso,
 * probando primero las agrupaciones excepcionales de menor tamaño.
 * No calcula horas ni modifica mesas, reservas o configuración del llamador.
 * @param input - Grupo, preferencia, mesas libres, sillas ocupadas y configuración opcional.
 * @returns Asignación completa o un motivo de rechazo, nunca ambos a la vez.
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
  // La configuración completa prevalece sobre el atajo de inventario input.tables.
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

  // Una elección de terraza no puede convertirse silenciosamente en una mesa interior.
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

  // El mínimo presupone seatsPerTable por mesa. Con inventario heterogéneo puede
  // necesitar ampliarse, manteniendo el orden de prioridad dentro de cada tamaño.
  const conventionalRequired = getInteriorRequiredTables(
    guestCount,
    assignmentConfig,
    reservationConfig.maxGuests,
  );
  const freeInterior = tables.filter(
    (table) => table.zone === "interior" && free.has(table.id),
  );
  for (
    let tableCount = conventionalRequired;
    tableCount <= freeInterior.length;
    tableCount += 1
  ) {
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
        false,
        occupiedChairs,
        reservationConfig.totalChairs,
        assignmentConfig,
      );
      if (assignment) return { assignment, reason: null };
    }
  }

  // Elegir interior no habilita su excepción mientras exista una distribución en terraza.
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

  // Solo después de agotar las plazas normales se admiten cabeceras. Su necesidad
  // depende de las sillas reales: también puede existir en el mínimo teórico o
  // en tamaños mayores, por lo que validateAssignment comprueba cada candidato.
  if (reservationConfig.allowIndoorHeadSeatsAsLastResort) {
    for (
      let tableCount = 1;
      tableCount <= freeInterior.length;
      tableCount += 1
    ) {
      if (
        guestCount > getPhysicalTableCapacity(tableCount, assignmentConfig)
      ) {
        continue;
      }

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
        if (assignment && assignment.headSeatsUsed > 0) {
          return { assignment, reason: null };
        }
      }
    }
  }

  if (preference.kind === "specific") {
    return failure("REQUESTED_TABLE_UNAVAILABLE");
  }
  return failure("NO_VALID_COMBINATION");
}
