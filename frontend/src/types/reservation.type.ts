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

export type TableAssignment = {
  zone: ReservationZone;
  tableIds: number[];
  guestCount: number;
  requiredTables: number;
  headSeatsUsed: number;
  isExceptional: boolean;
  assignmentMode: "automatic" | "specific";
};

export type TableAssignmentReason =
  | "INVALID_DATE"
  | "NO_AVAILABLE_TABLES"
  | "INSUFFICIENT_CHAIRS"
  | "SLOT_FULL"
  | "REQUESTED_TABLE_UNAVAILABLE"
  | "NO_VALID_COMBINATION"
  | "INDOOR_EXCEPTION_NOT_ALLOWED"
  | "INVALID_GUEST_COUNT"
  | "INVALID_TIME";

export type TableAssignmentResult =
  | { assignment: TableAssignment; reason: null }
  | { assignment: null; reason: TableAssignmentReason };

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
  configuration?: import("../services/reservationConfig").RestaurantConfiguration;
};

export type ReservationFormErrors = Partial<
  Record<"name" | "phone" | "observations" | "reservation", string>
>;