export type ReservationZone = "interior" | "terraza";

export type RestaurantTable = {
  id: number;
  number: number;
  zone: ReservationZone;
  x: number;
  y: number;
  normalChairCount: number;
};

export type TablePreference =
  | { kind: "automatic" }
  | { kind: "specific"; tableId: number };

export type ReservationDraft = {
  guestCount: number | null;
  date: string | null;
  time: string | null;
  tablePreference: TablePreference | null;
  name: string;
  phone: string;
  observations: string;
};

export type MockReservation = {
  date: string;
  startTime: string;
  guestCount: number;
  tableIds: number[];
};

export type TableAvailability = RestaurantTable & {
  available: boolean;
};

export type TimeSlotAvailability = {
  time: string;
  status: "available" | "unavailable";
};

export type ReservationConfirmation = {
  confirmationCode: string;
};

export type AvailabilityOptions = {
  reference?: Date;
  reservations?: readonly MockReservation[];
};

export type ReservationFormErrors = Partial<
  Record<"name" | "phone" | "observations" | "reservation", string>
>;