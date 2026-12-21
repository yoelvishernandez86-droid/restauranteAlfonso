import type {
  ReservationZone,
  RestaurantTable,
} from "../types/reservation.type";

export const RESERVATION_CONFIG = {
  timeZone: "Atlantic/Canary",
  openingTime: "12:00",
  closingTime: "22:00",
  // La duración de 90 minutos permite reservar hasta la hora de cierre.
  latestStartTime: "20:30",
  slotMinutes: 30,
  durationMinutes: 90,
  maxReservationsPerSlot: 2,
  maxGuests: 22,
  tableCount: 20,
  tablesPerZone: 10,
  totalChairs: 40,
  maxSingleTableGuests: 3,
} as const;

export const RESTAURANT_TABLES: RestaurantTable[] = Array.from(
  { length: RESERVATION_CONFIG.tableCount },
  (_, index) => {
    // Esta separación numérica es provisional; no expresa ubicación ni proximidad.
    const zone: ReservationZone =
      index < RESERVATION_CONFIG.tablesPerZone ? "interior" : "terraza";

    return { id: index + 1, zone };
  },
);
