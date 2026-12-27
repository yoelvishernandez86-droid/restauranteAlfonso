/** DTO HTTP snake_case y modelos públicos de presentación; no contienen reglas del motor. */
import type { ReservationZone, TableAssignmentReason, TableAvailability, TableAssignment, TablePreference, TimeSlotAvailability } from "./reservation.type.ts";

export type SnapshotDTO = { configuration_id: number; availability_revision: number; calculated_at: string };
export type PublicTableDTO = { id: number; number: number; zone: ReservationZone; x: number; y: number; normal_chair_count: number };
export type AssignmentDTO = { zone: ReservationZone; table_ids: number[]; guest_count: number; required_tables: number; head_seats_used: number; is_exceptional: boolean; assignment_mode: "automatic" | "specific" };
export type ConfigurationDTO = SnapshotDTO & {
  time_zone: string; opening_time: string; closing_time: string; first_reservation_time: string; latest_start_time: string;
  duration_minutes: number; slot_minutes: number; minimum_advance_minutes: number; min_guests: number; max_guests: number;
  total_chairs: number; max_reservations_per_slot: number; tables: PublicTableDTO[]; csrf_token: string;
};
export type SlotsDTO = SnapshotDTO & { date: string; guest_count: number; slots: (TimeSlotAvailability & { reason?: "RESERVATION_INTERVAL_OUT_OF_RANGE" })[] };
export type TablesDTO = SnapshotDTO & { date: string; time: string; guest_count: number; tables: (PublicTableDTO & { available: boolean })[]; assignment_reason: TableAssignmentReason | null; automatic_assignment: AssignmentDTO | null; requested_assignment: AssignmentDTO | null };
export type CreateReservationDTO = { date: string; time: string; guest_count: number; preference: { kind: "automatic" } | { kind: "specific"; table_id: number }; name: string; phone: string; notes: string; expected_configuration_id: number };
export type ConfirmationDTO = { id: string; confirmation_code: string; status: "confirmed"; guest_count: number; starts_at: string; ends_at: string; duration_minutes: number; local_date: string; local_time: string; time_zone: string; start_utc_offset_seconds: number; end_utc_offset_seconds: number; table_ids: number[]; zone: ReservationZone; configuration_id: number; revision: number };
export type FieldErrorsDTO = { [field: string]: { code: string; message: string }[] | FieldErrorsDTO };
export type ErrorDTO = { error: { code: string; message: string; fields: FieldErrorsDTO } };

export type Snapshot = { configurationId: number; availabilityRevision: number; calculatedAt: string };
export type PublicConfiguration = Snapshot & {
  timeZone: string; openingTime: string; closingTime: string; firstReservationTime: string; latestStartTime: string;
  durationMinutes: number; slotMinutes: number; minimumAdvanceMinutes: number; minGuests: number; maxGuests: number;
  totalChairs: number; maxReservationsPerSlot: number; tables: Omit<TableAvailability, "available">[];
};
export type SlotsAvailability = Snapshot & { date: string; guestCount: number; slots: TimeSlotAvailability[] };
export type TablesAvailability = Snapshot & { date: string; time: string; guestCount: number; preference: TablePreference; tables: TableAvailability[]; assignmentReason: TableAssignmentReason | null; automaticAssignment: TableAssignment | null; requestedAssignment: TableAssignment | null };
export type ConfirmedTable = Readonly<Pick<PublicTableDTO, "id" | "number" | "zone">>;
export type ConfirmationConditions = Readonly<{ configurationId: number; timeZone: string; durationMinutes: number; tables: readonly ConfirmedTable[] }>;
export type ConfirmedReservation = { id: string; confirmationCode: string; status: "confirmed"; guestCount: number; startsAt: string; endsAt: string; durationMinutes: number; tableIds: readonly number[]; tables: readonly ConfirmedTable[]; zone: ReservationZone; configurationId: number; revision: number; timeZone: string; localDate: string; localTime: string; endLocalDate: string; endLocalTime: string; startUtcOffsetSeconds: number; endUtcOffsetSeconds: number };
