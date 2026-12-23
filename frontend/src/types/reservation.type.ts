/** Implementación propia del frontend cubierta por esta documentación. */

export type ReservationZone = "interior" | "terraza";

/**
 * Describe el tipo o contrato RestaurantTable utilizado por el frontend.
 */
export type RestaurantTable = {
  id: number;
  number: number;
  zone: ReservationZone;
  x: number;
  y: number;
  normalChairCount: number;
};

/**
 * Describe el tipo o contrato TablePreference utilizado por el frontend.
 */
export type TablePreference =
  | { kind: "automatic" }
  | { kind: "specific"; tableId: number };

/**
 * Describe el tipo o contrato ReservationDraft utilizado por el frontend.
 */
export type ReservationDraft = {
  guestCount: number | null;
  date: string | null;
  time: string | null;
  tablePreference: TablePreference | null;
  name: string;
  phone: string;
  observations: string;
};

/**
 * Describe el tipo o contrato MockReservation utilizado por el frontend.
 */
export type MockReservation = {
  date: string;
  startTime: string;
  guestCount: number;
  tableIds: number[];
};

/**
 * Describe el tipo o contrato TableAvailability utilizado por el frontend.
 */
export type TableAvailability = RestaurantTable & {
  available: boolean;
};

/**
 * Describe el tipo o contrato TableAssignment utilizado por el frontend.
 */
export type TableAssignment = {
  zone: ReservationZone;
  tableIds: number[];
  guestCount: number;
  requiredTables: number;
  headSeatsUsed: number;
  isExceptional: boolean;
  assignmentMode: "automatic" | "specific";
};

/**
 * Describe el tipo o contrato TableAssignmentReason utilizado por el frontend.
 */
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

/**
 * Describe el tipo o contrato TableAssignmentResult utilizado por el frontend.
 */
export type TableAssignmentResult =
  | { assignment: TableAssignment; reason: null }
  | { assignment: null; reason: TableAssignmentReason };

/**
 * Describe el tipo o contrato TimeSlotAvailability utilizado por el frontend.
 */
export type TimeSlotAvailability = {
  time: string;
  status: "available" | "unavailable";
};

/**
 * Describe el tipo o contrato ReservationConfirmation utilizado por el frontend.
 */
export type ReservationConfirmation = {
  confirmationCode: string;
};

/**
 * Describe el tipo o contrato AvailabilityOptions utilizado por el frontend.
 */
export type AvailabilityOptions = {
  reference?: Date;
  reservations?: readonly MockReservation[];
  configuration?: import("../services/reservationConfig").RestaurantConfiguration;
};

/**
 * Describe el tipo o contrato ReservationFormErrors utilizado por el frontend.
 */
export type ReservationFormErrors = Partial<
  Record<"name" | "phone" | "observations" | "reservation", string>
>;