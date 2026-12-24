/**
 * Reúne los contratos del formulario, el inventario y los cálculos de reservas.
 * Los pasos React editan un ReservationDraft; el servicio cruza ese borrador
 * con reservas simuladas y el motor devuelve una asignación o un rechazo.
 * Las fechas y horas locales viajan como cadenas; la zona horaria se obtiene
 * de la configuración compartida, no de estos registros.
 * Estos tipos no implican modelos Django, persistencia ni peticiones de red.
 */

/** Zonas entre las que se distribuye el inventario; una agrupación usa solo una. */
export type ReservationZone = "interior" | "terraza";

/**
 * Mesa física compartida por la configuración, el motor y el plano interactivo.
 * Sus coordenadas sitúan el dibujo; no restringen la agrupación del motor.
 */
export type RestaurantTable = {
  /** Identificador positivo utilizado para asignaciones y referencias de prioridades. */
  id: number;
  /** Número visible de la mesa; coincide con id en el inventario inicial. */
  number: number;
  zone: ReservationZone;
  /** Coordenadas del centro en las unidades del lienzo SVG del plano. */
  x: number;
  y: number;
  /** Sillas habituales del inventario; el motor limita las normales a seatsPerTable. */
  normalChairCount: number;
};

/**
 * Elección del cliente: dejar decidir al motor o exigir una mesa concreta.
 * Una selección específica permite agrupar otras mesas, pero debe incluir tableId.
 */
export type TablePreference =
  | { kind: "automatic" }
  | { kind: "specific"; tableId: number };

/**
 * Selección temporal del asistente y datos de contacto escritos por el cliente.
 * Los valores null indican pasos pendientes o invalidados al reconciliar cambios;
 * todavía no representan una reserva confirmada ni almacenada.
 */
export type ReservationDraft = {
  guestCount: number | null;
  /** Día local del restaurante en formato YYYY-MM-DD. */
  date: string | null;
  /** Hora local de llegada HH:mm; no contiene un desplazamiento UTC. */
  time: string | null;
  tablePreference: TablePreference | null;
  name: string;
  phone: string;
  observations: string;
};

/**
 * Ocupación simulada que recibe el servicio para calcular mesas y sillas libres.
 * La duración no se almacena: se aplica la duración de la configuración consultada.
 */
export type MockReservation = {
  /** Día local YYYY-MM-DD y hora local de llegada HH:mm. */
  date: string;
  startTime: string;
  guestCount: number;
  /** Todas las mesas bloqueadas durante el intervalo de esa reserva. */
  tableIds: number[];
};

/**
 * Mesa enriquecida para el plano con la posibilidad de elegirla para ese grupo.
 * available exige una combinación válida que la incluya, además de estar libre.
 */
export type TableAvailability = RestaurantTable & {
  available: boolean;
};

/**
 * Distribución calculada para un grupo en una única zona, sin reservar recursos.
 * Conserva el orden decidido por las prioridades del motor para mostrar el resultado.
 */
export type TableAssignment = {
  zone: ReservationZone;
  tableIds: number[];
  guestCount: number;
  /** Número real de mesas asignadas; puede superar el mínimo teórico por capacidad. */
  requiredTables: number;
  /** Comensales que exceden los asientos normales de las mesas seleccionadas. */
  headSeatsUsed: number;
  /** Señala el uso de cabeceras interiores permitido como último recurso. */
  isExceptional: boolean;
  assignmentMode: "automatic" | "specific";
};

/**
 * Motivos de rechazo que permiten a servicio e interfaz explicar la indisponibilidad.
 * El motor físico usa los relativos a recursos y preferencias; el servicio añade
 * fecha, hora y cupo de llegadas al evaluar la solicitud completa.
 */
export type TableAssignmentReason =
  /** Fecha que no cumple formato o calendario. */
  | "INVALID_DATE"
  /** No quedan IDs libres utilizables para una selección automática. */
  | "NO_AVAILABLE_TABLES"
  /** El grupo excede las sillas globales disponibles en el intervalo. */
  | "INSUFFICIENT_CHAIRS"
  /** Se alcanzó el cupo de llegadas de la franja, aunque pudiera quedar aforo. */
  | "SLOT_FULL"
  /** La mesa concreta no existe, está ocupada o no puede integrar un reparto válido. */
  | "REQUESTED_TABLE_UNAVAILABLE"
  /** Hay recursos libres, pero ninguna agrupación satisface las reglas. */
  | "NO_VALID_COMBINATION"
  /** La elección interior requeriría cabeceras cuando aún hay alternativa en terraza. */
  | "INDOOR_EXCEPTION_NOT_ALLOWED"
  /** Cantidad no entera o fuera de uno a maxGuests. */
  | "INVALID_GUEST_COUNT"
  /** Hora inválida, fuera de horario, pasada, sin antelación o sin instante único. */
  | "INVALID_TIME";

/**
 * Resultado excluyente: asignación válida sin motivo, o rechazo sin asignación.
 * La unión permite comprobar assignment antes de acceder al reparto de mesas.
 */
export type TableAssignmentResult =
  | { assignment: TableAssignment; reason: null }
  | { assignment: null; reason: TableAssignmentReason };

/**
 * Estado de una hora de llegada de la rejilla, calculado para una fecha y grupo.
 * Se conservan las horas no disponibles para mostrarlas deshabilitadas.
 */
export type TimeSlotAvailability = {
  /** Hora local HH:mm que pertenece a la rejilla configurada. */
  time: string;
  /** available implica que el motor encontró al menos una asignación automática. */
  status: "available" | "unavailable";
};

/**
 * Acuse simulado que muestra el asistente tras revalidar la selección.
 * Su código no acredita una reserva persistida ni un identificador de Django.
 */
export type ReservationConfirmation = {
  confirmationCode: string;
};

/**
 * Dependencias opcionales de una consulta reproducible de disponibilidad.
 * Sin overrides, el servicio usa el reloj actual, los mocks relativos y la
 * configuración inicial; la fachada ligada a configuración impone la suya.
 */
export type AvailabilityOptions = {
  /** Instante absoluto de referencia para «hoy», horas pasadas y antelación. */
  reference?: Date;
  /** Sustituye los mocks, incluso con [] para simular un restaurante sin reservas. */
  reservations?: readonly MockReservation[];
  /** Horarios, recursos y prioridades que debe compartir todo el cálculo. */
  configuration?: import("../services/reservationConfig").RestaurantConfiguration;
};

/**
 * Mensajes del paso de contacto y del envío; solo existen claves con error.
 * reservation agrupa fallos generales, incluida una disponibilidad que cambió.
 */
export type ReservationFormErrors = Partial<
  Record<"name" | "phone" | "observations" | "reservation", string>
>;
