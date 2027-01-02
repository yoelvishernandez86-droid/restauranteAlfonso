/** Datos operativos autorizados; no contienen perfiles ni snapshots de auditoría. */
import type { CreateReservationDTO, PublicTableDTO } from "./reservation-api.type.ts";

export type ReservationStatus = "confirmed" | "arrived" | "completed" | "cancelled" | "no_show";
export type StaffAction = "create" | "edit" | "arrive" | "complete" | "no-show" | "cancel" | "correct-no-show";
export type StaffTable = Pick<PublicTableDTO, "id" | "number" | "zone">;
export type StaffSession = { authenticated: boolean; csrf_token: string; user: { id: number; name: string; can_view_history: boolean; can_manage_configuration: boolean; can_manage_reviews: boolean } | null };
export type StaffReceipt = {
  id: string; confirmation_code: string; revision: number; status: ReservationStatus; guest_count: number;
  name: string; phone: string; notes: string; local_date: string; local_time: string; tables: StaffTable[];
  zone: "terraza" | "interior"; configuration_id: number; origin: "online" | "phone" | "staff_manual";
  customer_registered: boolean; created_by_id: number | null;
  customer_reference: string | null;
  time_zone: string; starts_at: string; ends_at: string; duration_minutes: number;
  start_utc_offset_seconds: number; end_utc_offset_seconds: number;
  preference: { kind: "automatic" | "specific"; table_id: number | null };
};
export type StaffReservation = StaffReceipt & {
  created_by: { id: number; name: string } | null;
};
export type StaffAgenda = {
  date: string; today: string; time_zone: string; calculated_at: string; configuration_id: number;
  availability_revision: number; unchanged: boolean; reservations: StaffReservation[];
};
export type StaffCreate = CreateReservationDTO & { origin: "phone" | "staff_manual" };
export type StaffEdit = CreateReservationDTO & { expected_revision: number };
