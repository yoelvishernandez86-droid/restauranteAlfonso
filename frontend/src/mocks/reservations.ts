/**
 * Proporciona ocupaciones simuladas mientras el servicio no consulta un backend.
 * Las llegadas se expresan como desplazamientos de días respecto al instante
 * de referencia, de modo que siguen apareciendo reservas para hoy y mañana.
 * getMockReservations convierte esos desplazamientos en días locales utilizando
 * la zona del restaurante y devuelve las mesas de cada registro en arrays nuevos.
 * Estos datos solo sirven para calcular disponibilidad; las confirmaciones del
 * asistente no los modifican ni añaden nuevas reservas persistentes.
 */

import type { MockReservation } from "../types/reservation.type";
import {
  addCalendarDays,
  getCanaryDateKey,
  getDateDifferenceInDays,
} from "../utils/reservationDate.ts";

/**
 * Reserva de demostración cuyo día se expresa respecto al «hoy» de una consulta.
 * dayOffset: 0 significa hoy y 1 mañana; conserva el resto del contrato del servicio.
 */
type RelativeMockReservation = Omit<MockReservation, "date"> & {
  dayOffset: number;
};

/**
 * Escenarios iniciales de terraza para hoy y de interior para mañana.
 * Las horas de llegada y mesas son datos de demostración, no reglas del restaurante.
 */
export const MOCK_RESERVATIONS: RelativeMockReservation[] = [
  { dayOffset: 0, startTime: "12:30", guestCount: 2, tableIds: [1] },
  { dayOffset: 0, startTime: "13:00", guestCount: 4, tableIds: [2, 3] },
  { dayOffset: 0, startTime: "17:00", guestCount: 8, tableIds: [4, 5, 6] },
  { dayOffset: 0, startTime: "17:30", guestCount: 2, tableIds: [7] },
  { dayOffset: 0, startTime: "19:00", guestCount: 3, tableIds: [8] },
  { dayOffset: 1, startTime: "13:00", guestCount: 2, tableIds: [11] },
  { dayOffset: 1, startTime: "14:00", guestCount: 6, tableIds: [12, 13] },
  { dayOffset: 1, startTime: "18:00", guestCount: 3, tableIds: [15] },
  { dayOffset: 1, startTime: "18:30", guestCount: 5, tableIds: [16, 17] },
];

/**
 * Selecciona las ocupaciones del día consultado y materializa sus fechas relativas.
 * No modifica los registros originales; también copia tableIds para que el resultado
 * no comparta sus arrays de mesas con los escenarios de demostración.
 *
 * @param date - Fecha consultada en formato YYYY-MM-DD, validada por el servicio.
 * @param reference - Instante utilizado para determinar el día local de referencia.
 * Al omitirlo se captura una vez; el servicio siempre entrega el de su operación.
 * @param timeZone - Zona IANA; al omitirla se usa la configuración inicial.
 * @returns Reservas simuladas de ese día, o [] si no hay desplazamientos coincidentes.
 * @throws {RangeError} Si reference o timeZone no son válidos para Intl.
 */
export function getMockReservations(
  date: string,
  reference = new Date(),
  timeZone?: string,
): MockReservation[] {
  const today = getCanaryDateKey(reference, timeZone);
  const dayOffset = getDateDifferenceInDays(today, date);

  return MOCK_RESERVATIONS.filter(
    (reservation) => reservation.dayOffset === dayOffset,
  ).map((reservation) => ({
    date: addCalendarDays(today, reservation.dayOffset),
    startTime: reservation.startTime,
    guestCount: reservation.guestCount,
    tableIds: [...reservation.tableIds],
  }));
}
