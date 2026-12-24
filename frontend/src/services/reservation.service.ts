/**
 * Resuelve la disponibilidad temporal que consume el asistente de reservas.
 * Combina reservas simuladas o inyectadas con la configuración del restaurante
 * y delega las agrupaciones físicas en tableAssignmentEngine.
 * Las consultas, la reconciliación del borrador y la confirmación simulada pueden
 * compartir una configuración mediante createReservationService.
 * Cada operación captura una referencia temporal y la propaga también a los mocks;
 * una operación posterior vuelve a consultar el reloj si no recibe reference.
 * No comunica con Django ni registra reservas: confirmar solo vuelve a comprobar
 * los recursos y produce un código de demostración.
 */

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
 * Reserva existente convertida en un intervalo absoluto de ocupación.
 * start y end son milisegundos desde Unix; arrivalMinute conserva los minutos
 * locales desde medianoche para contar llegadas en una franja de apertura.
 */
type ReservationInterval = {
  reservation: MockReservation;
  start: number;
  end: number;
  arrivalMinute: number;
};

/**
 * Datos del día reutilizados al consultar varias franjas o mesas.
 * reference fija el instante de evaluación; reservationsByTable permite buscar
 * solapamientos sin recorrer todas las reservas para cada mesa del plano.
 */
type AvailabilityContext = {
  date: string;
  reference: Date;
  reservations: ReservationInterval[];
  reservationsByTable: Map<number, ReservationInterval[]>;
};

/**
 * Resultado intermedio para una hora y un grupo de comensales.
 * freeTablesByZone contiene mesas libres durante todo el intervalo solicitado.
 * requiredTables es un mínimo teórico: las marcas de tables todavía no prueban
 * todas las agrupaciones; el motor realiza esa comprobación después.
 */
type AvailabilitySnapshot = {
  tables: TableAvailability[];
  freeTablesByZone: Map<ReservationZone, RestaurantTable[]>;
  requiredTables: number;
};

/** Zonas independientes de agrupación; las sillas sí forman un fondo común. */
const RESERVATION_ZONES: readonly ReservationZone[] = ["terraza", "interior"];

/**
 * Valida una configuración y liga a ella todas las operaciones del asistente.
 * Cada método conserva la firma de la función homónima, salvo que la
 * configuración queda fijada y prevalece sobre options.configuration.
 * Conserva la referencia recibida; no crea una copia profunda ni la congela.
 * La referencia temporal se resuelve por invocación, nunca al crear la fachada.
 *
 * @param configuration - Recursos, horarios y reglas usados en todo el flujo.
 * @returns Fachada de consultas, reconciliación y confirmación simulada.
 * @throws {RangeError} Si la configuración incumple las validaciones estructurales.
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
    /** Consulta las mesas seleccionables; parámetros y retorno de getAvailableTables. */
    getAvailableTables: (
      date: string,
      time: string,
      guestCount: number,
      options: AvailabilityOptions = {},
    ) => getAvailableTables(date, time, guestCount, {
      ...options,
      configuration,
    }),
    /** Enumera el horario y sus estados según getAvailableTimeSlots. */
    getAvailableTimeSlots: (
      date: string,
      guestCount: number,
      options: AvailabilityOptions = {},
    ) => getAvailableTimeSlots(date, guestCount, {
      ...options,
      configuration,
    }),
    /** Resuelve una preferencia con el contrato de getTableAssignment. */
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
    /** Reúne plano, propuestas y motivo según getReservationAvailability. */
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
    /** Conserva el motivo de rechazo definido por getTableAssignmentResult. */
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
    /** Revalida el borrador con reconcileReservationDraft y estas mismas reglas. */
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
    /** Simula la confirmación con submitMockReservation, sin guardar la reserva. */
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
 * Comprueba formato HH:mm, intervalo de apertura y alineación de la franja.
 * No evalúa fecha, cambios estacionales ni recursos disponibles.
 *
 * @param time - Hora local introducida o seleccionada por el cliente.
 * @param configuration - Configuración opcional; usa la predeterminada si se omite.
 * @returns Si la hora pertenece al horario de inicio permitido.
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
 * Convierte una hora estricta HH:mm en minutos desde medianoche.
 * @param time - Hora local interna, sin segundos ni normalización implícita.
 * @returns Minuto del día entre 0 y 1439.
 * @throws {RangeError} Si el valor no representa una hora válida.
 */
function toMinutes(time: string): number {
  const parsed = parseReservationTime(time);
  if (!parsed.valid) {
    throw new RangeError(`Hora de reserva no válida: ${time}`);
  }
  return parsed.minuteOfDay;
}

/**
 * Da formato HH:mm a los minutos calculados al generar las franjas.
 * @param minutes - Minutos desde medianoche, ya acotados por la configuración.
 * @returns Hora local con dos dígitos en ambos campos.
 */
function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;
}

/**
 * Calcula el mínimo teórico de mesas usando la capacidad individual y cabeceras.
 * Sirve como filtro inicial; no comprueba disponibilidad ni reglas del interior.
 * @param guestCount - Número entero de comensales dentro del límite configurado.
 * @param configuration - Capacidades y límite del grupo que consulta el servicio.
 * @returns Una mesa o el mínimo de mesas agrupadas necesario.
 * @throws {RangeError} Si los comensales están fuera del rango permitido.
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
 * Expone la capacidad física teórica de un número de mesas de una misma zona.
 * No suma sillas disponibles ni garantiza que exista una agrupación asignable.
 * @param tableCount - Cantidad de mesas; no puede superar la zona más numerosa.
 * @param configuration - Inventario y reglas físicas; por defecto, los iniciales.
 * @returns Máximo configurado de comensales, incluidas las cabeceras permitidas.
 * @throws {RangeError} Si la cantidad no es entera o queda fuera del inventario.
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
 * Elige la fuente de ocupación sin acceder a una API ni modificar los registros.
 * @param date - Día local consultado en formato YYYY-MM-DD.
 * @param options - Reservas inyectadas y referencia ya resuelta por la operación pública.
 * @param configuration - Aporta la zona horaria del día de referencia.
 * @returns El conjunto inyectado, incluso si está vacío, o los mocks del día.
 * No consulta el reloj: sus consumidores deben propagar su mismo reference.
 */
function getBookings(
  date: string,
  { reference, reservations }: AvailabilityOptions & { reference: Date },
  configuration: RestaurantConfiguration,
): readonly MockReservation[] {
  return reservations ??
    getMockReservations(date, reference, configuration.reservation.timeZone);
}

/**
 * Filtra las reservas del día y prepara sus intervalos e índice por mesa.
 * Todas usan la duración vigente de la configuración, pues el mock no almacena
 * una duración individual. La ocupación se calcula entre instantes absolutos.
 * @param date - Día local al que se limita la consulta.
 * @param reservations - Ocupaciones simuladas o proporcionadas por el llamador.
 * @param reference - Instante que se conservará para evaluar antelación.
 * @param configuration - Zona horaria, duración e inventario del restaurante.
 * @returns Contexto reutilizable por todas las franjas de esa consulta.
 * @throws {RangeError} Si una reserva del día tiene una hora inválida o ambigua.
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
 * Descarta días pasados, el minuto actual y horas que no cumplen la antelación.
 * También rechaza horas locales inexistentes o ambiguas durante cambios de hora.
 * @param date - Día local de la nueva reserva.
 * @param time - Hora HH:mm, previamente validada como valor de horario.
 * @param reference - Instante de comparación; permite consultas reproducibles.
 * @param configuration - Zona horaria y antelación mínima en minutos.
 * @returns Si la hora debe quedar deshabilitada por una restricción temporal.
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
 * Detecta intersección entre intervalos semiabiertos [inicio, fin).
 * Así una mesa puede reutilizarse exactamente al terminar la reserva anterior.
 * @param firstStart - Inicio absoluto del primer intervalo, en milisegundos.
 * @param firstEnd - Fin exclusivo del primer intervalo, en milisegundos.
 * @param secondStart - Inicio absoluto del segundo intervalo, en milisegundos.
 * @param secondEnd - Fin exclusivo del segundo intervalo, en milisegundos.
 * @returns Si ambos intervalos comparten tiempo de ocupación.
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
 * Localiza la franja de llegadas que contiene un minuto local del día.
 * Las franjas se anclan a la apertura, incluso si no coincide con una hora exacta.
 * @param arrivalMinute - Minutos desde medianoche de una llegada.
 * @param configuration - Apertura y tamaño de cada franja, en minutos.
 * @returns Inicio inclusivo y fin exclusivo de esa franja, en minutos locales.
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
 * Comprueba el límite de llegadas y el máximo simultáneo de sillas compartidas.
 * Barre los cambios de ocupación durante todo el intervalo candidato; no suma
 * indiscriminadamente reservas que ocupan partes distintas de ese intervalo.
 * @param start - Inicio absoluto solicitado, en milisegundos.
 * @param arrivalMinute - Hora local expresada en minutos desde medianoche.
 * @param guestCount - Sillas que necesita el nuevo grupo.
 * @param context - Reservas existentes del día y referencia de consulta.
 * @param reservationConfiguration - Duración, franjas y aforo global.
 * @returns Si ninguna franja de llegada ni instante supera el límite configurado.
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
  // Recortar los intervalos al candidato permite medir solo su ventana de uso.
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

    // Las salidas y entradas del mismo instante se compensan antes de comprobar
    // el aforo; no hay una ocupación artificial entre dos reservas consecutivas.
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
 * Explica un rechazo global antes de intentar buscar agrupaciones de mesas.
 * @param start - Inicio absoluto candidato, en milisegundos.
 * @param arrivalMinute - Minuto local que determina la franja de llegadas.
 * @param guestCount - Número de sillas adicionales requeridas.
 * @param context - Ocupaciones del día consultado.
 * @param reservationConfiguration - Límites horarios y de sillas compartidas.
 * @returns SLOT_FULL con prioridad sobre INSUFFICIENT_CHAIRS, o null si cabe.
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
 * Obtiene las mesas libres durante toda la reserva y las separa por zona.
 * Si falla el horario, la antelación o el aforo global, ambas zonas quedan vacías.
 * Las marcas de tables son preliminares y no sustituyen la validación del motor.
 * @param time - Hora local candidata en formato HH:mm.
 * @param guestCount - Tamaño del grupo, ya validado por la operación pública.
 * @param context - Intervalos e instante de referencia de la consulta.
 * @param configuration - Reglas temporales, capacidades e inventario.
 * @returns Mesas del plano, mesas libres por zona y mínimo teórico necesario.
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
 * Envía al motor las mesas libres de una consulta temporal ya resuelta.
 * @param snapshot - Estado intermedio de disponibilidad para una hora concreta.
 * @param guestCount - Comensales que debe acomodar la agrupación.
 * @param preference - Asignación automática o mesa obligatoria del grupo.
 * @param configuration - Las mismas reglas con las que se construyó el snapshot.
 * @returns Asignación física válida o null; esta variante descarta el motivo.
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
 * Calcula si cada mesa puede incluirse en una agrupación válida para el cliente.
 * available no significa que la mesa sola baste: se prueba como origen específico
 * de una asignación, con la misma lógica que se usará al seleccionarla en el plano.
 * @param date - Fecha local YYYY-MM-DD.
 * @param time - Hora local HH:mm dentro del horario configurado.
 * @param guestCount - Número de comensales del grupo.
 * @param options - Referencia, ocupaciones y configuración opcionales.
 * @returns Inventario con marcas de selección; [] ante fecha de calendario, grupo
 * u horario inválidos. Las horas pasadas o sin instante único conservan las mesas
 * con available: false.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
 */
export function getAvailableTables(
  date: string,
  time: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TableAvailability[] {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  const reference = options.reference ?? new Date();
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return [];
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) return [];
  const context = createAvailabilityContext(
    date,
    getBookings(date, { reference, reservations: options.reservations }, configuration),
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
 * Reúne los datos que la página necesita para el plano y el resumen de selección.
 * Prueba cada mesa como origen y obtiene propuestas automática y solicitada.
 * El plano y el motivo detallado comparten el instante y las ocupaciones resueltos
 * al comenzar la consulta, aunque el reloj real cruce una frontera durante el cálculo.
 * @param date - Fecha local YYYY-MM-DD seleccionada en el asistente.
 * @param time - Hora local HH:mm que se desea comprobar.
 * @param guestCount - Número de comensales solicitado.
 * @param preference - Modo automático o mesa que debe pertenecer al grupo.
 * @param options - Configuración, instante de referencia y reservas opcionales.
 * @returns Mesas seleccionables, propuestas y motivo de rechazo de la preferencia.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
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
  const reference = options.reference ?? new Date();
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
  const reservations = getBookings(date, { reference, reservations: options.reservations }, configuration);
  const context = createAvailabilityContext(
    date,
    reservations,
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
      { reference, reservations, configuration },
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
 * Resuelve una preferencia después de comprobar horario, sillas y solapamientos.
 * @param date - Fecha local YYYY-MM-DD de llegada.
 * @param time - Hora local HH:mm de llegada.
 * @param guestCount - Número de comensales.
 * @param preference - Modo automático o mesa específica que debe incluirse.
 * @param options - Ocupaciones, referencia y configuración opcionales.
 * @returns Asignación válida o null ante entrada inválida o falta de recursos.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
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
  const reference = options.reference ?? new Date();
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return null;
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) return null;
  const context = createAvailabilityContext(
    date,
    getBookings(date, { reference, reservations: options.reservations }, configuration),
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
 * Devuelve una asignación o un motivo de rechazo utilizable por la interfaz.
 * Valida primero comensales, fecha y hora; después antelación, llegadas y sillas,
 * y finalmente delega las restricciones de agrupación al motor físico.
 * @param date - Fecha local YYYY-MM-DD.
 * @param time - Hora local HH:mm, interpretada en la zona del restaurante.
 * @param guestCount - Número de personas que necesitan asiento.
 * @param preference - Modo automático o mesa obligatoria.
 * @param options - Referencia, reservas y configuración para esta evaluación.
 * @returns Unión excluyente entre asignación válida y código de rechazo.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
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
  const reference = options.reference ?? new Date();
  if (!isValidGuestCount(guestCount, configuration.reservation)) {
    return { assignment: null, reason: "INVALID_GUEST_COUNT" };
  }
  if (!isValidReservationDateKey(date)) {
    return { assignment: null, reason: "INVALID_DATE" };
  }
  if (!isValidReservationTimeValue(time, configuration.reservation)) {
    return { assignment: null, reason: "INVALID_TIME" };
  }

  const context = createAvailabilityContext(
    date,
    getBookings(date, { reference, reservations: options.reservations }, configuration),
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
 * Enumera las franjas desde apertura hasta el último inicio efectivo.
 * Cada estado exige una asignación automática posible para todo el intervalo;
 * las horas pasadas, sin aforo o ambiguas se mantienen con estado unavailable.
 * El contexto de reservas se construye una vez y se reutiliza entre franjas.
 * La referencia capturada también determina el día local de los mocks.
 * @param date - Día local consultado en formato YYYY-MM-DD.
 * @param guestCount - Número de comensales para el que se busca disponibilidad.
 * @param options - Referencia, ocupaciones y configuración opcionales.
 * @returns Horario con estados, o [] si la entrada o el horario no son válidos.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
 */
export function getAvailableTimeSlots(
  date: string,
  guestCount: number,
  options: AvailabilityOptions = {},
): TimeSlotAvailability[] {
  const configuration =
    options.configuration ?? DEFAULT_RESTAURANT_CONFIGURATION;
  const reference = options.reference ?? new Date();
  if (
    !isValidReservationDateKey(date) ||
    !isValidGuestCount(guestCount, configuration.reservation)
  ) {
    return [];
  }
  const context = createAvailabilityContext(
    date,
    getBookings(date, { reference, reservations: options.reservations }, configuration),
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
 * Revalida las selecciones dependientes al cambiar datos del asistente.
 * Sin día o comensales borra hora y preferencia; sin disponibilidad horaria borra
 * ambas, y si solo falla la agrupación conserva la hora y elimina la preferencia.
 * Los datos de contacto permanecen intactos y no se validan en esta operación.
 * Las comprobaciones de hora y mesa comparten una única fuente de ocupaciones
 * y el mismo reference, que se captura una vez si el llamador lo omite.
 * @param draft - Borrador temporal que se desea conservar en lo posible.
 * @param reference - Instante de evaluación; por defecto, el actual.
 * @param configuration - Reglas compartidas con las consultas de disponibilidad.
 * @param reservations - Ocupaciones inyectadas; si se omiten, se usan los mocks.
 * @returns El mismo objeto si la selección completa sigue siendo reservable;
 * en los demás casos, una copia, aunque sus campos puedan conservar los valores.
 * @throws {RangeError} Si una reserva existente del día tiene una hora inválida.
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

  const bookings = getBookings(draft.date, { reference, reservations }, configuration);

  const timeStillAvailable =
    draft.time !== null &&
    getAvailableTimeSlots(draft.date, draft.guestCount, {
      reference,
      configuration,
      reservations: bookings,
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
    { reference, configuration, reservations: bookings },
  );

  return assignment.assignment
    ? draft
    : { ...draft, tablePreference: null };
}

/**
 * Simula una confirmación tras volver a comprobar la selección y sus recursos.
 * La promesa no realiza peticiones ni persiste ocupación. El contacto se valida
 * en Reservas.tsx, mientras que aquí se valida únicamente la selección reservable.
 * @param draft - Borrador con comensales, día, hora y preferencia completos.
 * @param reference - Instante usado para revalidar antelación y disponibilidad.
 * @param configuration - Configuración aplicada también en el resto del flujo.
 * @param reservations - Ocupaciones opcionales compartidas con las consultas.
 * @returns Promesa con un código ALF-SIM derivado de reference, el mismo instante
 * usado para revalidar. Es un identificador de demostración sin garantía de unicidad.
 * @throws {Error} Rechaza la promesa si faltan datos o la selección no es reservable.
 * @throws {RangeError} Rechaza si una reserva existente tiene una hora inválida.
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
    confirmationCode: `ALF-SIM-${reference.getTime().toString(36).toUpperCase()}`,
  };
}
