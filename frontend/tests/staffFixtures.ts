/** Datos exclusivamente de pruebas de la API operativa. */
import type { StaffAgenda, StaffCreate, StaffReceipt, StaffReservation, StaffSession } from "../src/types/staff.type.ts";
import { configuration, confirmation, DAY } from "./publicApiFixtures.ts";
import { adaptConfiguration } from "../src/services/reservation-api.ts";

export const staffConfiguration = { ...configuration, tables: configuration.tables.map((table, i) => ({ ...table, id: 101 + i, number: 22 + i })) };
export const staffConditions = adaptConfiguration(staffConfiguration);

export const staffSession: StaffSession = { authenticated: true, csrf_token: configuration.csrf_token, user: { id: 8, name: "Personal de prueba", can_view_history: false, can_manage_configuration: false, can_manage_reviews: false } };
export const staffReservation: StaffReservation = {
  id: confirmation.id, confirmation_code: confirmation.confirmation_code, revision: 1, status: "confirmed", guest_count: 2,
  name: "Cliente de prueba", phone: "+34 600 123 456", notes: "Silla infantil", local_date: DAY, local_time: "13:00",
  tables: [{ id: 101, number: 22, zone: "terraza" }], zone: "terraza", configuration_id: 1, origin: "online",
  customer_registered: false, customer_reference: null, created_by_id: null, created_by: null, preference: { kind: "automatic", table_id: null },
  time_zone: "Atlantic/Canary", starts_at: confirmation.starts_at, ends_at: confirmation.ends_at, duration_minutes: 90,
  start_utc_offset_seconds: 3600, end_utc_offset_seconds: 3600,
};
export const staffAgenda: StaffAgenda = { date: DAY, today: DAY, time_zone: configuration.time_zone, calculated_at: configuration.calculated_at, configuration_id: 1, availability_revision: 2, unchanged: false, reservations: [staffReservation] };
export const staffCreate: StaffCreate = { date: DAY, time: "13:00", guest_count: 2, preference: { kind: "automatic" }, name: "Cliente de prueba", phone: "+34 600 123 456", notes: "Silla infantil", expected_configuration_id: 1, origin: "phone" };
export function receipt(row = staffReservation): StaffReceipt {
  const { created_by: author, ...data } = row;
  void author;
  return data;
}
