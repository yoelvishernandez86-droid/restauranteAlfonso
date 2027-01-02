/** Sesión Django y adaptación del contrato operativo. Reutiliza transporte y DTO públicos. */
import { APIClient, ReservationAPIError } from "./api.ts";
import { adaptConfiguration, decodeConfiguration, decodeSlots, decodeTables, decodeConfirmation, adaptTables } from "./reservation-api.ts";
import { isCivilDate } from "../utils/publicReservationDate.ts";
import { instantMicroseconds } from "../utils/confirmedReservation.ts";
import type { TablePreference } from "../types/reservation.type.ts";
import type { StaffAgenda, StaffReceipt, StaffReservation, StaffSession, StaffTable } from "../types/staff.type.ts";
import type { PublicConfiguration } from "../types/reservation-api.type.ts";

const invalid = (): never => { throw new Error("Respuesta operativa incompatible."); };
const record = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : invalid();
const text = (v: unknown): string => typeof v === "string" ? v : invalid();
const integer = (v: unknown): number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : invalid();
const bool = (v: unknown): boolean => typeof v === "boolean" ? v : invalid();
const date = (v: unknown): string => isCivilDate(v) ? v : invalid();
const time = (v: unknown): string => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : invalid();
const choice = <T extends string>(v: unknown, values: readonly T[]): T => typeof v === "string" && values.includes(v as T) ? v as T : invalid();
const nullableId = (v: unknown): number | null => v === null ? null : integer(v);
function staffTables(value: unknown): StaffTable[] {
  if (!Array.isArray(value) || !value.length) return invalid();
  const rows = value.map(item => { const t = record(item); return { id: integer(t.id), number: integer(t.number), zone: choice(t.zone, ["terraza", "interior"] as const) }; });
  if (new Set(rows.map(t => t.id)).size !== rows.length) return invalid();
  return rows;
}
export function decodeStaffReceipt(value: unknown): StaffReceipt {
  const v = record(value);
  const tables = staffTables(v.tables), preference = record(v.preference);
  const temporal = decodeConfirmation({ ...v, status: "confirmed", table_ids: tables.map(t => t.id) });
  const kind = choice(preference.kind, ["automatic", "specific"] as const), tableId = nullableId(preference.table_id);
  if ((kind === "automatic") !== (tableId === null)) invalid();
  const result: StaffReceipt = {
    id: text(v.id), confirmation_code: text(v.confirmation_code), revision: integer(v.revision),
    status: choice(v.status, ["confirmed", "arrived", "completed", "cancelled", "no_show"]),
    guest_count: integer(v.guest_count), name: text(v.name), phone: text(v.phone), notes: text(v.notes),
    local_date: date(v.local_date), local_time: time(v.local_time), tables,
    zone: choice(v.zone, ["terraza", "interior"]), configuration_id: integer(v.configuration_id),
    origin: choice(v.origin, ["online", "phone", "staff_manual"]), customer_registered: bool(v.customer_registered),
    created_by_id: nullableId(v.created_by_id),
    customer_reference: v.customer_reference === null ? null : text(v.customer_reference),
    time_zone: temporal.time_zone, starts_at: temporal.starts_at, ends_at: temporal.ends_at, duration_minutes: temporal.duration_minutes,
    start_utc_offset_seconds: temporal.start_utc_offset_seconds, end_utc_offset_seconds: temporal.end_utc_offset_seconds,
    preference: { kind, table_id: tableId },
  };
  if ("customer_user_id" in v || result.customer_registered !== (result.customer_reference !== null)
    || (result.customer_reference !== null && !/^[a-f0-9]{64}$/.test(result.customer_reference))
    || (result.origin === "online" && result.created_by_id !== null)
    || result.tables.some(t => t.zone !== result.zone)) invalid();
  return result;
}
export function decodeStaffSession(value: unknown): StaffSession {
  const v = record(value), user = v.user === null ? null : record(v.user);
  const session: StaffSession = { authenticated: bool(v.authenticated), csrf_token: text(v.csrf_token), user: user && { id: integer(user.id), name: text(user.name), can_view_history: bool(user.can_view_history), can_manage_configuration: bool(user.can_manage_configuration), can_manage_reviews: bool(user.can_manage_reviews) } };
  if (!/^[a-zA-Z0-9]{64}$/.test(session.csrf_token) || session.authenticated !== (session.user !== null)) invalid();
  return session;
}
function decodeReservation(value: unknown): StaffReservation {
  const v = record(value), author = v.created_by === null ? null : record(v.created_by);
  const data = decodeStaffReceipt(v);
  if ((data.origin === "online" && author) || (author && author.id !== data.created_by_id)) invalid();
  return { ...data, created_by: author && { id: integer(author.id), name: text(author.name) } };
}
export function decodeAgenda(value: unknown): StaffAgenda {
  const v = record(value);
  if (!Array.isArray(v.reservations)) return invalid();
  const result: StaffAgenda = { date: date(v.date), today: date(v.today), time_zone: text(v.time_zone), calculated_at: text(v.calculated_at), configuration_id: integer(v.configuration_id), availability_revision: integer(v.availability_revision), unchanged: bool(v.unchanged), reservations: v.reservations.map(decodeReservation) };
  instantMicroseconds(result.calculated_at);
  if ((result.unchanged && result.reservations.length > 0) || result.reservations.some(r => r.local_date !== result.date) || new Set(result.reservations.map(r => r.id)).size !== result.reservations.length) invalid();
  return result;
}
export class StaffAPI {
  transport: APIClient;
  private configurationTask: Promise<PublicConfiguration> | null = null;
  scope: "staff" | "manager";
  constructor(transport = new APIClient(), scope: "staff" | "manager" = "staff") { this.transport = transport; this.scope = scope; }
  session() { return this.transport.request(`${this.scope}/session/`, decodeStaffSession); }
  login(username: string, password: string, csrf: string) { return this.transport.request(`${this.scope}/login/`, decodeStaffSession, { body: JSON.stringify(this.scope === "manager" ? { email: username, password } : { username, password }), csrf }); }
  logout(csrf: string) { return this.transport.request(`${this.scope}/logout/`, decodeStaffSession, { body: "{}", csrf }); }
  agenda(day: string | null, previous: StaffAgenda | null, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (day) query.set("date", day);
    if (previous && (!day || previous.date === day)) { query.set("known_date", previous.date); query.set("known_revision", String(previous.availability_revision)); }
    return this.transport.request(`${this.scope}/agenda/?${query}`, decodeAgenda, { signal });
  }
  configuration() {
    if (!this.configurationTask) this.configurationTask = this.transport.request("restaurant/configuration/", decodeConfiguration).then(adaptConfiguration).finally(() => { this.configurationTask = null; });
    return this.configurationTask;
  }
  slots(day: string, guests: number, reservationId: string | undefined, signal: AbortSignal) {
    const query = new URLSearchParams({ date: day, guest_count: String(guests) });
    if (reservationId) query.set("reservation_id", reservationId);
    return this.transport.request(`${this.scope}/availability/slots/?${query}`, decodeSlots, { signal }).then(dto => {
      if (dto.date !== day || dto.guest_count !== guests) throw new ReservationAPIError("protocol");
      return dto;
    });
  }
  tables(day: string, time: string, guests: number, preference: TablePreference, reservationId: string | undefined, signal: AbortSignal) {
    const query = new URLSearchParams({ date: day, time, guest_count: String(guests), preference: preference.kind });
    if (preference.kind === "specific") query.set("table_id", String(preference.tableId));
    if (reservationId) query.set("reservation_id", reservationId);
    return this.transport.request(`${this.scope}/availability/tables/?${query}`, decodeTables, { signal }).then(dto => {
      if (dto.date !== day || dto.time !== time || dto.guest_count !== guests) throw new ReservationAPIError("protocol");
      try { return adaptTables(dto, preference); } catch { throw new ReservationAPIError("protocol"); }
    });
  }
  operate(path: string, body: string, key: string, csrf: string) { return this.transport.request(`${this.scope}/reservations/${path}`, decodeStaffReceipt, { body, key, csrf }); }
}
