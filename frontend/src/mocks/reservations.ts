/** Implementación propia del frontend cubierta por esta documentación. */

import type { MockReservation } from "../types/reservation.type";
import {
  addCalendarDays,
  getCanaryDateKey,
  getDateDifferenceInDays,
} from "../utils/reservationDate.ts";

/**
 * Describe el tipo o contrato RelativeMockReservation utilizado por el frontend.
 */
type RelativeMockReservation = Omit<MockReservation, "date"> & {
  dayOffset: number;
};

/** Constante exportada MOCK_RESERVATIONS usada por el flujo de reservas. */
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
 * Ejecuta la lógica de getMockReservations en el flujo del frontend.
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
