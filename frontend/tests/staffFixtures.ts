/** Datos exclusivamente de pruebas de la API operativa. */
import type { StaffAgenda, StaffCreate, StaffReceipt, StaffReservation, StaffSession } from "../src/types/staff.type.ts";
import { configuration, confirmation, DAY } from "./publicApiFixtures.ts";

export const staffSession: StaffSession = { authenticated: true, csrf_token: configuration.csrf_token, user: { id: 8, name: "Personal de prueba", can_view_history: false, can_manage_configuration: false } };
export const staffReservation: StaffReservation = {
  id: confirmation.id, confirmation_code: confirmation.confirmation_code, revision: 1, status: "confirmed", guest_count: 2,
  name: "Cliente de prueba", phone: "+34 600 123 456", notes: "Silla infantil", local_date: DAY, local_time: "13:00",
  tables: [{ id: 101, number: 22, zone: "terraza" }], zone: "terraza", configuration_id: 1, origin: "online",
  customer_registered: false, created_by: null, preference: { kind: "automatic", table_id: null },
  time_zone: "Atlantic/Canary", starts_at: confirmation.starts_at, ends_at: confirmation.ends_at, duration_minutes: 90,
};
export const staffAgenda: StaffAgenda = { date: DAY, today: DAY, time_zone: configuration.time_zone, calculated_at: configuration.calculated_at, configuration_id: 1, availability_revision: 2, unchanged: false, reservations: [staffReservation] };
export const staffCreate: StaffCreate = { date: DAY, time: "13:00", guest_count: 2, preference: { kind: "automatic" }, name: "Cliente de prueba", phone: "+34 600 123 456", notes: "Silla infantil", expected_configuration_id: 1, origin: "phone" };
export function receipt(row = staffReservation): StaffReceipt {
  return { id: row.id, confirmation_code: row.confirmation_code, revision: row.revision, status: row.status, guest_count: row.guest_count,
    name: row.name, phone: row.phone, notes: row.notes, local_date: row.local_date, local_time: row.local_time, tables: row.tables,
    zone: row.zone, configuration_id: row.configuration_id, origin: row.origin, customer_registered: row.customer_registered, created_by_id: row.created_by?.id ?? null };
}
