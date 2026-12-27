/** Fixtures HTTP exclusivos de pruebas; nunca se importan en la aplicación. */
import { APIClient } from "../src/services/api.ts";
import { ReservationAPI } from "../src/services/reservation-api.ts";
import { ReservationFlow } from "../src/services/reservationFlow.ts";
import type { ConfigurationDTO, SlotsDTO, TablesDTO, ConfirmationDTO } from "../src/types/reservation-api.type.ts";

export const DAY = "2030-06-15";
export const configuration: ConfigurationDTO = { configuration_id: 1, availability_revision: 2, calculated_at: "2030-06-15T09:00:00+00:00", time_zone: "Atlantic/Canary", opening_time: "12:00", closing_time: "22:00", first_reservation_time: "13:00", latest_start_time: "20:30", duration_minutes: 90, slot_minutes: 30, minimum_advance_minutes: 60, min_guests: 1, max_guests: 22, total_chairs: 6, max_reservations_per_slot: 2, tables: [{ id: 1, number: 1, zone: "terraza", x: 824, y: 520, normal_chair_count: 3 }, { id: 2, number: 2, zone: "terraza", x: 720, y: 520, normal_chair_count: 3 }], csrf_token: "a".repeat(64) };
export const slots: SlotsDTO = { configuration_id: 1, availability_revision: 2, calculated_at: configuration.calculated_at, date: DAY, guest_count: 2, slots: [{ time: "13:00", status: "available" }, { time: "13:30", status: "available" }] };
const assignment = { zone: "terraza" as const, table_ids: [1], guest_count: 2, required_tables: 1, head_seats_used: 0, is_exceptional: false, assignment_mode: "automatic" as const };
export const tables: TablesDTO = { configuration_id: 1, availability_revision: 2, calculated_at: configuration.calculated_at, date: DAY, time: "13:00", guest_count: 2, tables: configuration.tables.map(t => ({ ...t, available: true })), assignment_reason: null, automatic_assignment: assignment, requested_assignment: assignment };
export const confirmation: ConfirmationDTO = { id: "276832d8-25aa-4796-81ed-1418695c5350", confirmation_code: "ALF-EE5D33D60929425B9CC89293456A50BC", status: "confirmed", guest_count: 2, starts_at: "2030-06-15T12:00:00+00:00", ends_at: "2030-06-15T13:30:00+00:00", duration_minutes: 90, local_date: DAY, local_time: "13:00", time_zone: "Atlantic/Canary", start_utc_offset_seconds: 3600, end_utc_offset_seconds: 3600, table_ids: [2], zone: "terraza", configuration_id: 1, revision: 1 };
export function json(value: unknown, status = 200, headers: HeadersInit = {}): Response { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } }); }
export function failure(code: string, status = 409, fields = {}, headers = {}) { return json({ error: { code, message: "Mensaje del servidor", fields } }, status, headers); }
export type RequestCall = { path: string; options: RequestInit };
export function harness(handler?: (request: RequestCall) => Response | Promise<Response>) {
  const calls: RequestCall[] = [];
  let now = 0, keys = 0;
  const fetcher: typeof fetch = async (input, options) => {
    const request = { path: String(input), options: options ?? {} }; calls.push(request);
    if (handler) return handler(request);
    return defaultResponse(request);
  };
  const api = new ReservationAPI(new APIClient(fetcher));
  const flow = new ReservationFlow(api, () => now, () => `test-key-${++keys}`);
  return { api, flow, calls, advance: (ms: number) => { now += ms; }, keyCount: () => keys };
}
export function defaultResponse({ path }: RequestCall): Response {
  const url = new URL(path, "http://restaurant.test");
  if (path.includes("configuration")) return json(configuration);
  if (path.includes("/slots/")) return json({ ...slots, date: url.searchParams.get("date"), guest_count: Number(url.searchParams.get("guest_count")) });
  if (path.includes("/tables/")) {
    const preference = url.searchParams.get("preference");
    return json({ ...tables, date: url.searchParams.get("date"), time: url.searchParams.get("time"), guest_count: Number(url.searchParams.get("guest_count")), automatic_assignment: { ...assignment, guest_count: Number(url.searchParams.get("guest_count")) }, requested_assignment: { ...assignment, guest_count: Number(url.searchParams.get("guest_count")), assignment_mode: preference, ...(preference === "specific" ? { table_ids: [Number(url.searchParams.get("table_id"))] } : {}) } });
  }
  return json(confirmation, 201);
}
export async function readyAtContact(flow: ReservationFlow) {
  await flow.loadConfiguration();
  flow.dispatch({ type: "reconcile", step: 5, draft: { guestCount: 2, date: DAY, time: "13:00", tablePreference: { kind: "automatic" }, name: " Ana García ", phone: "+34 (600) 123-456", observations: "Contacto conservado" } });
  await flow.ensureAvailability();
}
