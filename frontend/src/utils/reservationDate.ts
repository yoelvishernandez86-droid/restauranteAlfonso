/**
 * Traduce entre fechas locales del restaurante, calendario e instantes absolutos.
 * El servicio y los mocks usan estas utilidades para compartir el mismo «hoy»;
 * el calendario React utiliza las operaciones de días, meses y presentación.
 * Las funciones con nombre Canary aceptan otra zona IANA explícita y conservan
 * Atlantic/Canary como valor inicial de la configuración.
 * Las horas inexistentes o repetidas por cambios estacionales no se reservan:
 * su conversión devuelve null en lugar de escoger un instante implícitamente.
 */

import { DEFAULT_RESTAURANT_CONFIGURATION } from "../services/reservationConfig.ts";
import { isValidReservationDateKey } from "./reservationValidation.ts";

export { isValidReservationDateKey };

/**
 * Campos numéricos de un instante observado en una zona, incluidos sus segundos.
 * month utiliza el rango humano 1–12; hour utiliza el ciclo 0–23. Los segundos
 * permiten conservar offsets históricos que no son múltiplos de un minuto.
 */
type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

/**
 * Representa campos de calendario en UTC sin reinterpretar los años 0–99 como 1900–1999.
 * Usa setUTCFullYear sobre una base fija; Date normaliza meses y días desbordados.
 * Este Date sirve para aritmética y presentación civil, no convierte una hora del
 * restaurante a un instante: esa responsabilidad corresponde a getZonedDateTimeTimestamp.
 * @param year - Año gregoriano completo que debe conservarse, incluidos 1–99.
 * @param month - Mes con índice JavaScript: enero es 0 y diciembre es 11.
 * @param day - Día del mes; cero representa el último día del mes anterior.
 * @param hour - Hora UTC usada como campo auxiliar, por defecto medianoche.
 * @param minute - Minutos UTC del campo auxiliar; por defecto, cero.
 * @param second - Segundos UTC, necesarios para offsets históricos; por defecto, cero.
 * @returns Nueva representación UTC, sin depender de la zona horaria del proceso.
 */
export function createUtcCalendarDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(hour, minute, second, 0);
  return date;
}

/**
 * Extrae campos locales con Intl, sin depender de la zona del navegador o proceso.
 * hourCycle h23 evita representar la medianoche como 24:00 al convertir offsets.
 *
 * @param date - Instante absoluto que se observará en la zona solicitada.
 * @param timeZone - Identificador IANA admitido por Intl.DateTimeFormat.
 * @returns Año gregoriano, mes, día, hora, minuto y segundo locales como números.
 * @throws {RangeError} Si la fecha o la zona no son válidas para Intl.
 */
function getDateTimeParts(
  date: Date,
  timeZone: string,
): DateTimeParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    era: "short",
    hourCycle: "h23",
  }).formatToParts(date);

  /** Lee el campo de Intl solicitado y convierte sus dígitos en número. */
  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);

  // Las muestras cercanas al año 1 pueden caer en el año astronómico 0 (1 a. C.).
  // Intl muestra el año dentro de su era; reconstruirlo evita offsets de un año.
  const year = getPart("year");
  const beforeCommonEra = parts.find((part) => part.type === "era")?.value === "BC";
  return {
    year: beforeCommonEra ? 1 - year : year,
    month: getPart("month"),
    day: getPart("day"),
    hour: getPart("hour"),
    minute: getPart("minute"),
    second: getPart("second"),
  };
}

/**
 * Obtiene el día local correspondiente a un instante para formularios y mocks.
 * @param reference - Instante de referencia; se toma el reloj actual si se omite.
 * @param timeZone - Zona del restaurante, con el valor inicial de configuración por defecto.
 * @returns Clave de calendario construida con año, mes y día locales.
 * @throws {RangeError} Si reference o timeZone no son válidos para Intl.
 */
export function getCanaryDateKey(
  reference = new Date(),
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): string {
  const { year, month, day } = getDateTimeParts(reference, timeZone);
  return formatDateKey(year, month, day);
}

/**
 * Obtiene el minuto del reloj local desde medianoche, sin medir tiempo transcurrido.
 * Se usa para rechazar una llegada de hoy cuya hora ya haya pasado.
 * @param reference - Instante absoluto observado, o el reloj actual.
 * @param timeZone - Zona IANA; por defecto, la del restaurante inicial.
 * @returns Minuto local entre 0 y 1439, sin considerar segundos.
 * @throws {RangeError} Si reference o timeZone no son válidos para Intl.
 */
export function getCanaryMinuteOfDay(
  reference = new Date(),
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): number {
  const { hour, minute } = getDateTimeParts(reference, timeZone);
  return hour * 60 + minute;
}

/**
 * Resuelve una fecha y hora locales solo cuando corresponden a un único instante.
 * Explora offsets alrededor del día pedido y verifica cada candidato en la zona;
 * cero coincidencias indica un hueco horario y dos indican una hora repetida.
 * Conserva el año completo y los segundos de los offsets históricos; la hora
 * HH:mm de entrada representa siempre el segundo cero de ese minuto local.
 *
 * @param dateKey - Día local en formato YYYY-MM-DD y con calendario válido.
 * @param time - Hora local estricta HH:mm.
 * @param timeZone - Zona IANA que interpreta ambos valores.
 * @returns Milisegundos desde época Unix; null para entrada inválida, hueco o ambigüedad.
 */
export function getZonedDateTimeTimestamp(
  dateKey: string,
  time: string,
  timeZone: string,
): number | null {
  if (
    !isValidReservationDateKey(dateKey) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
  ) {
    return null;
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  // Esta marca UTC es un punto de partida para buscar offsets, no el instante local real.
  const requestedAsUtc = createUtcCalendarDate(year, month - 1, day, hour, minute).getTime();
  const offsets = new Set<number>();

  try {
    // Las muestras a ambos lados permiten recoger offsets anteriores y posteriores al cambio.
    for (const hoursFromRequested of [-36, -12, 0, 12, 36]) {
      const sample = requestedAsUtc + hoursFromRequested * 60 * 60_000;
      const parts = getDateTimeParts(new Date(sample), timeZone);
      const localAsUtc = createUtcCalendarDate(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second,
      ).getTime();
      offsets.add(localAsUtc - sample);
    }
  } catch {
    return null;
  }

  const matchingInstants = [...offsets]
    .map((offset) => requestedAsUtc - offset)
    .filter((timestamp) => {
      const actual = getDateTimeParts(new Date(timestamp), timeZone);
      return (
        actual.year === year &&
        actual.month === month &&
        actual.day === day &&
        actual.hour === hour &&
        actual.minute === minute &&
        actual.second === 0
      );
    });

  // Exigir una única coincidencia evita desplazar huecos o elegir una de las horas repetidas.
  return matchingInstants.length === 1 ? matchingInstants[0] : null;
}

/**
 * Une campos de calendario con al menos cuatro cifras de año y dos de mes y día.
 * No valida los campos: los llamadores deben comprobar el contrato YYYY-MM-DD.
 * @param year - Año completo; los años 1–99 conservan sus ceros iniciales.
 * @param month - Mes de calendario, normalmente entre 1 y 12.
 * @param day - Día de calendario que el llamador debe haber comprobado.
 * @returns Clave con estructura año-mes-día para los valores recibidos.
 */
export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Desplaza días de calendario usando UTC para evitar sumar horas durante cambios DST.
 * Date normaliza los desbordamientos conservando el año completo, incluidos 1–99.
 * @param dateKey - Día de origen con formato y calendario válidos.
 * @param days - Desplazamiento de días, negativo para retroceder.
 * @returns Clave de la fecha obtenida tras el desplazamiento.
 * @throws {RangeError} Si dateKey no supera la validación del calendario.
 */
export function addCalendarDays(dateKey: string, days: number): string {
  if (!isValidReservationDateKey(dateKey)) {
    throw new RangeError(`Fecha de reserva no válida: ${dateKey}`);
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = createUtcCalendarDate(year, month - 1, day + days);

  return formatDateKey(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

/**
 * Desplaza el mes visible del calendario conservando el año completo mediante UTC.
 * Normaliza los cambios de año sin trasladar los años 1–99 al siglo XX.
 * @param year - Año del mes que está mostrando el calendario.
 * @param month - Mes con índice JavaScript: enero es 0 y diciembre es 11.
 * @param offset - Número de meses que avanzar o retroceder, normalmente 1 o -1.
 * @returns Año y mes de destino; month sigue utilizando índices 0–11.
 */
export function addCalendarMonths(
  year: number,
  month: number,
  offset: number,
): { year: number; month: number } {
  const date = createUtcCalendarDate(year, month + offset, 1);

  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

/**
 * Compara claves válidas cuyo orden textual coincide con el de calendario.
 * @param dateKey - Día local que se desea deshabilitar si está en el pasado.
 * @param today - Día de referencia; por defecto, el actual en la zona inicial.
 * @returns true solo si ambas claves son válidas y dateKey es anterior a today.
 */
export function isDateBeforeToday(
  dateKey: string,
  today = getCanaryDateKey(),
): boolean {
  if (!isValidReservationDateKey(dateKey) || !isValidReservationDateKey(today)) {
    return false;
  }
  return dateKey < today;
}

/**
 * Calcula una distancia entre días conservando los años completos, incluidos 1–99.
 * No depende de la duración local de cada día ni de la zona horaria del proceso.
 * Los mocks usan este desplazamiento para elegir sus ocupaciones relativas.
 * @param start - Clave de origen; el llamador debe proporcionar una fecha válida.
 * @param end - Clave de destino, igualmente sin validación interna.
 * @returns Días de end menos start; es negativo si el destino es anterior.
 */
export function getDateDifferenceInDays(start: string, end: string): number {
  const [startYear, startMonth, startDay] = start.split("-").map(Number);
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  const startTime = createUtcCalendarDate(startYear, startMonth - 1, startDay).getTime();
  const endTime = createUtcCalendarDate(endYear, endMonth - 1, endDay).getTime();

  // Ambos extremos son medianoches UTC; cada día de esta aritmética dura 86 400 000 ms.
  return Math.round((endTime - startTime) / 86_400_000);
}

/**
 * Presenta una fecha para el resumen y las etiquetas accesibles en español.
 * La entrada es una fecha civil, no un instante: se representa y formatea en UTC
 * para conservar sus campos en cualquier zona, incluso si esa zona omitió el día.
 * timeZone se valida por compatibilidad con el contrato, sin desplazar el calendario.
 * @param dateKey - Clave de calendario que el llamador debe haber validado.
 * @param timeZone - Zona IANA del restaurante; no cambia los campos de una fecha civil.
 * @returns Texto con día de la semana, día, mes y año según es-ES.
 * @throws {RangeError} Si dateKey no es un día válido o Intl no admite timeZone.
 */
export function formatReservationDate(
  dateKey: string,
  timeZone = DEFAULT_RESTAURANT_CONFIGURATION.reservation.timeZone,
): string {
  if (!isValidReservationDateKey(dateKey)) {
    throw new RangeError(`Fecha de reserva no válida: ${dateKey}`);
  }
  // Validar la zona mantiene el rechazo explícito de configuraciones erróneas,
  // aunque la etiqueta civil no deba convertirse como un instante entre zonas.
  new Intl.DateTimeFormat("es-ES", { timeZone });
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = createUtcCalendarDate(year, month - 1, day);

  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}
