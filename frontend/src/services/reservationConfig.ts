/**
 * Define el inventario inicial y las políticas configurables del restaurante.
 * Separa horarios y límites operativos de las capacidades y prioridades físicas
 * que consume tableAssignmentEngine; las coordenadas también alimentan el plano.
 * La fábrica combina overrides para probar otros escenarios sin reasignar defaults,
 * pero conserva referencias a los arrays y no valida ni congela el resultado.
 * createReservationService invoca el validador antes de ofrecer su fachada.
 */

import type {
  ReservationZone,
  RestaurantTable,
} from "../types/reservation.type";

/** Valores iniciales de la política de reservas; pueden sobrescribirse en la fábrica. */
export const RESERVATION_CONFIG = {
  /** Zona IANA usada para convertir días y horas del restaurante a instantes. */
  timeZone: "Atlantic/Canary",
  /** Horario local del mismo día: no se modelan servicios que crucen medianoche. */
  openingTime: "12:00",
  closingTime: "22:00",
  // La duración de 90 minutos permite reservar hasta la hora de cierre.
  latestStartTime: "20:30",
  /** Separación entre horas de llegada, en minutos y anclada a la apertura. */
  slotMinutes: 30,
  /** Ocupación por reserva, en minutos absolutos; también limita la última llegada. */
  durationMinutes: 90,
  /** Cupo de llegadas por franja, distinto del número de reservas simultáneas. */
  maxReservationsPerSlot: 2,
  /** Máximo operativo por grupo, compatible con la capacidad de una sola zona. */
  maxGuests: 22,
  /** Inventario global de sillas compartidas entre terraza e interior. */
  totalChairs: 42,
  /** Permite reducir mesas interiores usando cabeceras cuando fallan las opciones previas. */
  allowIndoorHeadSeatsAsLastResort: true,
  /** Antelación mínima en minutos; cero no habilita horas ya transcurridas. */
  minimumAdvanceMinutes: 0,
} as const;

/** Preferencias iniciales de distribución y límites de asientos usados por el motor. */
export const TABLE_ASSIGNMENT_CONFIG = {
  /** Orden para grupos de uno o dos comensales con selección automática. */
  terraceSmallTablePriority: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const,
  /** Para tres personas se priorizan 9 y 10, que tienen tres sillas habituales. */
  terraceThreePersonPriority: [9, 10, 1, 2, 3, 4, 5, 6, 7, 8] as const,
  /** Parejas que ganan prioridad frente a otros agrupamientos equivalentes. */
  terracePairTables: [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
    [9, 10],
  ] as const,
  /** Una secuencia por número de mesas, para automático o mesa de origen 1. */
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
  /** La variante de origen 2 conserva esa mesa al principio de la secuencia. */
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
  /** Tercera mesa preferida junto a 1 y 2, en este orden de búsqueda. */
  terraceThreeTableAlternatives: [4, 6, 8] as const,
  /** Recorrido de mesas interiores para favorecer agrupaciones consecutivas. */
  interiorTableOrder: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const,
  /** Orígenes que invierten el recorrido anterior cuando se elige una mesa concreta. */
  interiorReverseOrderOrigins: [16, 17, 18, 19, 20] as const,
  /** Tríos preferidos por mesa de origen; su tamaño también debe encajar en el grupo. */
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
  /** Asientos normales utilizables por mesa, limitados además por sus sillas reales. */
  seatsPerTable: 2,
  /** Tope físico independiente para una mesa aislada, incluidas sus cabeceras. */
  singleTableCapacity: 3,
  /** Cabeceras máximas de una mesa aislada y del conjunto de varias mesas. */
  singleTableHeadSeats: 1,
  groupHeadSeats: 2,
} as const;

/**
 * Configuración completa que se transmite sin cambiar entre los pasos del cálculo.
 * reservation define la política temporal y operativa; tables describe recursos;
 * assignment define capacidades y criterios de preferencia del reparto físico.
 * Los números de duración y antelación se expresan en minutos; las horas son HH:mm.
 * Los arrays readonly evitan escrituras mediante este contrato, sin congelar objetos.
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
  /** Inventario consultado tanto por disponibilidad como por el plano y el motor. */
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
 * Combina los valores iniciales con overrides parciales de cada bloque.
 * Crea objetos reservation y assignment nuevos; tablas y arrays no sobrescritos
 * siguen compartiendo referencias con los defaults. No modifica ni valida la entrada.
 *
 * @param overrides - Campos de política, inventario completo o criterios que reemplazar.
 * @returns Configuración combinada, pendiente de validateRestaurantConfiguration.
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
 * Calcula el tope de comensales de una mesa o de una agrupación de la misma zona.
 * Para varias mesas suma asientos normales y las cabeceras del conjunto, no por mesa.
 * No comprueba sillas libres ni cuántas mesas existen en el inventario.
 *
 * @param tableCount - Número entero positivo de mesas agrupadas.
 * @param assignment - Capacidades configuradas; por defecto, las iniciales.
 * @returns Capacidad física teórica, incluidas las cabeceras permitidas.
 * @throws {RangeError} Si tableCount no es un entero positivo.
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
 * Distingue las cabeceras de una mesa aislada de las de una agrupación completa.
 * Es un límite físico; la política de excepción interior se aplica en el motor.
 *
 * @param tableCount - Número entero positivo de mesas agrupadas.
 * @param assignment - Límites de cabeceras, con los valores iniciales por defecto.
 * @returns Máximo de cabeceras del conjunto, sin multiplicarlo por las mesas.
 * @throws {RangeError} Si tableCount no es un entero positivo.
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

/** Centros SVG de las mesas 1–10; el índice determina su identificador inicial. */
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

/** Centros SVG de las mesas 11–20; son coordenadas visuales, no distancias del motor. */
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

/**
 * Inventario inicial: diez mesas por zona y 42 sillas en total.
 * Las mesas 9 y 10 cuentan con tres sillas habituales; las demás, con dos.
 * El stock es compartido: agrupar mesas no crea sillas adicionales.
 */
export const RESTAURANT_TABLES: RestaurantTable[] = [
  // La numeración se deriva de las posiciones; solo las dos últimas añaden una silla.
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

/** Configuración común usada cuando una operación no recibe una alternativa explícita. */
export const DEFAULT_RESTAURANT_CONFIGURATION =
  createRestaurantConfiguration();

/**
 * Detecta incoherencias entre política, inventario, capacidades y referencias de mesas.
 * Comprueba formatos y orden horario, zona IANA, intervalos enteros, sillas y que
 * maxGuests quepa en alguna zona; no exige adyacencia geométrica entre mesas.
 * La fábrica del servicio transforma estos diagnósticos en un RangeError.
 *
 * @param configuration - Configuración completa que se desea usar, o la inicial.
 * @returns Claves de las restricciones incumplidas; [] indica validación satisfactoria.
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
  // El límite global puede reducir el stock utilizable, pero nunca inventar sillas.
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
  /** Convierte una hora local estricta HH:mm a minutos; devuelve null si no encaja. */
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
  /**
   * Acota el aforo de una zona por sillas normales, cabeceras y capacidad configurada.
   * @param zone - Zona cuyo inventario completo se agruparía para un único grupo.
   * @returns Capacidad máxima teórica, o cero si no hay mesas en esa zona.
   */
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
  // Un único grupo no puede sumar la capacidad de terraza e interior.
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
