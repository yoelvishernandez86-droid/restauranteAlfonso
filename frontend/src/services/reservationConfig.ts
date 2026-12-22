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
  totalChairs: 42,
  maxSingleTableGuests: 3,
} as const;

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

export const RESTAURANT_TABLES: RestaurantTable[] = [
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
