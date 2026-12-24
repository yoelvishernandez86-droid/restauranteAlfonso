/**
 * Valida los valores básicos del formulario sin consultar reservas ni inventario.
 * El servicio reutiliza estas comprobaciones antes de calcular disponibilidad;
 * la configuración aporta horarios, rejilla, duración y límite de comensales.
 * Las horas se interpretan aquí como minutos locales de un mismo día.
 * reservationDate resuelve después la zona horaria y los cambios estacionales:
 * que una hora pase esta validación no garantiza que exista como instante.
 */

import { DEFAULT_RESTAURANT_CONFIGURATION } from "../services/reservationConfig.ts";
import type { RestaurantConfiguration } from "../services/reservationConfig.ts";

/**
 * Resultado del análisis estricto de HH:mm, sin normalización automática.
 * minuteOfDay solo existe si la entrada era válida y cuenta minutos desde medianoche.
 */
export type ParsedReservationTime =
  | { valid: true; minuteOfDay: number }
  | { valid: false };

/**
 * Acepta únicamente cadenas HH:mm entre 00:00 y 23:59 y calcula su minuto local.
 * La expresión exige dos dígitos por campo: «9:00» o «24:00» no se corrigen.
 *
 * @param value - Entrada sin validar, incluida cualquier clase de valor externo.
 * @returns Unión discriminada con los minutos desde medianoche o valid: false.
 */
export function parseReservationTime(value: unknown): ParsedReservationTime {
  if (typeof value !== "string") return { valid: false };
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    return { valid: false };
  }

  const [hourText, minuteText] = value.split(":");
  const minuteOfDay =
    Number(hourText) * 60 + Number(minuteText);

  return { valid: true, minuteOfDay };
}

/**
 * Comprueba el formato YYYY-MM-DD y los días del calendario gregoriano, incluidos
 * bisiestos. El cálculo aritmético evita reinterpretar años 1–99 mediante Date.UTC.
 * No aplica horarios, antelación ni límites respecto al día actual.
 *
 * @param value - Posible clave de fecha local, todavía sin validar.
 * @returns true si es una cadena con año positivo, mes y día de calendario válidos.
 */
export function isValidReservationDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
}

/**
 * Verifica que el tamaño del grupo sea un entero dentro del límite operativo.
 * La existencia de mesas o sillas suficientes se comprueba posteriormente.
 *
 * @param value - Cantidad recibida del formulario u otra entrada externa.
 * @param configuration - Política que aporta maxGuests; usa la inicial si se omite.
 * @returns true para un entero entre uno y maxGuests, ambos incluidos.
 */
export function isValidGuestCount(
  value: unknown,
  configuration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= configuration.maxGuests
  );
}

/**
 * Obtiene la última llegada que respeta el cierre y deja transcurrir toda la reserva.
 * Limita latestStartTime por closingTime menos durationMinutes y redondea hacia
 * atrás a la rejilla anclada en openingTime, evitando generar horas intermedias.
 *
 * @param configuration - Horas locales y duraciones en minutos de la política.
 * @returns Minuto local de la última llegada; null si los valores no permiten calcularla.
 */
export function getEffectiveLatestStart(
  configuration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
): number | null {
  const opening = parseReservationTime(configuration.openingTime);
  const configuredLatest = parseReservationTime(configuration.latestStartTime);
  const closing = parseReservationTime(configuration.closingTime);
  if (
    !opening.valid ||
    !configuredLatest.valid ||
    !closing.valid ||
    !Number.isInteger(configuration.slotMinutes) ||
    configuration.slotMinutes <= 0 ||
    !Number.isInteger(configuration.durationMinutes) ||
    configuration.durationMinutes <= 0
  ) {
    return null;
  }

  const physicalLimit = closing.minuteOfDay - configuration.durationMinutes;
  let effective = Math.min(configuredLatest.minuteOfDay, physicalLimit);
  if (effective < opening.minuteOfDay) return null;
  effective -=
    (effective - opening.minuteOfDay) % configuration.slotMinutes;
  return effective;
}

/**
 * Expone en HH:mm el límite de llegada calculado para mostrarlo en la interfaz.
 * @param configuration - Política opcional; al omitirla se usan los valores iniciales.
 * @returns Hora local alineada con la rejilla, o null si no hay un límite calculable.
 */
export function getEffectiveLatestStartTime(
  configuration?: RestaurantConfiguration["reservation"],
): string | null {
  const minuteOfDay = getEffectiveLatestStart(configuration);
  if (minuteOfDay === null) return null;
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, "0")}:${String(
    minuteOfDay % 60,
  ).padStart(2, "0")}`;
}

/**
 * Comprueba que una hora estricta pertenece a la rejilla y al horario efectivo.
 * No evalúa su fecha, si ya pasó, su antelación ni su existencia durante un cambio DST.
 *
 * @param value - Hora local candidata sin validar.
 * @param reservationConfiguration - Apertura, cierre, última llegada e intervalos.
 * @returns true si cabe entre apertura y última llegada en un salto exacto de slotMinutes.
 */
export function isValidReservationTimeValue(
  value: unknown,
  reservationConfiguration = DEFAULT_RESTAURANT_CONFIGURATION.reservation,
): boolean {
  const parsed = parseReservationTime(value);
  if (!parsed.valid) return false;

  const configuration = reservationConfiguration;
  const opening = parseReservationTime(configuration.openingTime);
  const latest = getEffectiveLatestStart(configuration);
  if (!opening.valid || latest === null) return false;

  return (
    parsed.minuteOfDay >= opening.minuteOfDay &&
    parsed.minuteOfDay <= latest &&
    (parsed.minuteOfDay - opening.minuteOfDay) %
      configuration.slotMinutes ===
      0
  );
}
