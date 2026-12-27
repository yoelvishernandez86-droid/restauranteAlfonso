/** Validación de DTO y adaptación explícita snake_case → camelCase, sin motor local. */
import { APIClient, ReservationAPIError } from "./api.ts";
import { isCivilDate } from "../utils/publicReservationDate.ts";
import { instantMicroseconds, utcOffsetSeconds } from "../utils/confirmedReservation.ts";
import type { AssignmentDTO, ConfigurationDTO, ConfirmationDTO, PublicTableDTO, SnapshotDTO, SlotsDTO, TablesDTO, PublicConfiguration, Snapshot, TablesAvailability } from "../types/reservation-api.type.ts";
import type { TableAssignment, TableAssignmentReason, TablePreference } from "../types/reservation.type.ts";

const reasons: TableAssignmentReason[] = ["INVALID_GUEST_COUNT", "INVALID_DATE", "INVALID_TIME", "SLOT_FULL", "INSUFFICIENT_CHAIRS", "REQUESTED_TABLE_UNAVAILABLE", "NO_AVAILABLE_TABLES", "INDOOR_EXCEPTION_NOT_ALLOWED", "NO_VALID_COMBINATION"];
function invalid(): never { throw new Error("Respuesta incompatible con el contrato."); }
function record(v: unknown): Record<string, unknown> { return v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : invalid(); }
function text(v: unknown): string { return typeof v === "string" && v.length > 0 ? v : invalid(); }
function integer(v: unknown, min = 1): number { return typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : invalid(); }
function numeric(v: unknown): number { return typeof v === "number" && Number.isFinite(v) ? v : invalid(); }
function bool(v: unknown): boolean { return typeof v === "boolean" ? v : invalid(); }
function list<T>(v: unknown, decode: (item: unknown) => T): T[] { return Array.isArray(v) ? v.map(decode) : invalid(); }
function choice<T extends string>(v: unknown, values: readonly T[]): T { return typeof v === "string" && values.includes(v as T) ? v as T : invalid(); }
function time(v: unknown): string { return typeof v === "string" && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(v) ? v : invalid(); }
function date(v: unknown): string { return isCivilDate(v) ? v : invalid(); }
function instant(v: unknown): string {
  const value = text(v);
  instantMicroseconds(value);
  return value;
}
function unique(values: number[]) { if (!values.length || new Set(values).size !== values.length) invalid(); return values; }
function snapshot(v: Record<string, unknown>): SnapshotDTO {
  return { configuration_id: integer(v.configuration_id), availability_revision: integer(v.availability_revision), calculated_at: instant(v.calculated_at) };
}
function table(value: unknown): PublicTableDTO {
  const v = record(value);
  return { id: integer(v.id), number: integer(v.number), zone: choice(v.zone, ["terraza", "interior"]), x: numeric(v.x), y: numeric(v.y), normal_chair_count: integer(v.normal_chair_count) };
}
function assignment(value: unknown): AssignmentDTO | null {
  if (value === null) return null;
  const v = record(value);
  const result: AssignmentDTO = { zone: choice(v.zone, ["terraza", "interior"]), table_ids: unique(list(v.table_ids, item => integer(item))), guest_count: integer(v.guest_count), required_tables: integer(v.required_tables), head_seats_used: integer(v.head_seats_used, 0), is_exceptional: bool(v.is_exceptional), assignment_mode: choice(v.assignment_mode, ["automatic", "specific"]) };
  if (result.required_tables !== result.table_ids.length) invalid();
  return result;
}
export function decodeConfiguration(value: unknown): ConfigurationDTO {
  const v = record(value);
  const timeZone = text(v.time_zone);
  new Intl.DateTimeFormat("es-ES", { timeZone });
  const result: ConfigurationDTO = { ...snapshot(v), time_zone: timeZone, opening_time: time(v.opening_time), closing_time: time(v.closing_time), first_reservation_time: time(v.first_reservation_time), latest_start_time: time(v.latest_start_time), duration_minutes: integer(v.duration_minutes), slot_minutes: integer(v.slot_minutes), minimum_advance_minutes: integer(v.minimum_advance_minutes, 0), min_guests: integer(v.min_guests), max_guests: integer(v.max_guests), total_chairs: integer(v.total_chairs), max_reservations_per_slot: integer(v.max_reservations_per_slot), tables: list(v.tables, table), csrf_token: text(v.csrf_token) };
  unique(result.tables.map(t => t.id)); unique(result.tables.map(t => t.number));
  if (result.min_guests > result.max_guests || !/^[a-zA-Z0-9]{64}$/.test(result.csrf_token)) invalid();
  return result;
}
export function decodeSlots(value: unknown): SlotsDTO {
  const v = record(value);
  const slots = list(v.slots, item => {
    const s = record(item);
    const status = choice(s.status, ["available", "unavailable"]);
    return { time: time(s.time), status, ...(s.reason === undefined ? {} : { reason: choice(s.reason, ["RESERVATION_INTERVAL_OUT_OF_RANGE"]) }) };
  });
  if (new Set(slots.map(s => s.time)).size !== slots.length || slots.some(s => s.reason && s.status === "available")) invalid();
  return { ...snapshot(v), date: date(v.date), guest_count: integer(v.guest_count), slots };
}
export function decodeTables(value: unknown): TablesDTO {
  const v = record(value);
  const result: TablesDTO = { ...snapshot(v), date: date(v.date), time: time(v.time), guest_count: integer(v.guest_count), tables: list(v.tables, item => ({ ...table(item), available: bool(record(item).available) })), assignment_reason: v.assignment_reason === null ? null : choice(v.assignment_reason, reasons), automatic_assignment: assignment(v.automatic_assignment), requested_assignment: assignment(v.requested_assignment) };
  unique(result.tables.map(t => t.id));
  if ((result.assignment_reason === null) !== (result.requested_assignment !== null)) invalid();
  for (const a of [result.requested_assignment, result.automatic_assignment]) if (a && (a.guest_count !== result.guest_count || a.table_ids.some(id => !result.tables.some(t => t.id === id && t.zone === a.zone)))) invalid();
  return result;
}
export function decodeConfirmation(value: unknown): ConfirmationDTO {
  const v = record(value);
  const result: ConfirmationDTO = { id: text(v.id), confirmation_code: text(v.confirmation_code), status: choice(v.status, ["confirmed"]), guest_count: integer(v.guest_count), starts_at: instant(v.starts_at), ends_at: instant(v.ends_at), duration_minutes: integer(v.duration_minutes), local_date: date(v.local_date), local_time: time(v.local_time), time_zone: text(v.time_zone), start_utc_offset_seconds: utcOffsetSeconds(v.start_utc_offset_seconds), end_utc_offset_seconds: utcOffsetSeconds(v.end_utc_offset_seconds), table_ids: unique(list(v.table_ids, item => integer(item))), zone: choice(v.zone, ["terraza", "interior"]), configuration_id: integer(v.configuration_id), revision: integer(v.revision) };
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(result.id) || !result.confirmation_code.startsWith("ALF-") || result.confirmation_code.startsWith("ALF-SIM-") || instantMicroseconds(result.ends_at) - instantMicroseconds(result.starts_at) !== BigInt(result.duration_minutes) * 60_000_000n) invalid();
  return result;
}
export const adaptSnapshot = (v: SnapshotDTO): Snapshot => ({ configurationId: v.configuration_id, availabilityRevision: v.availability_revision, calculatedAt: v.calculated_at });
export const adaptTable = (v: PublicTableDTO) => ({ id: v.id, number: v.number, zone: v.zone, x: v.x, y: v.y, normalChairCount: v.normal_chair_count });
export function adaptAssignment(v: AssignmentDTO | null): TableAssignment | null {
  return v && { zone: v.zone, tableIds: v.table_ids, guestCount: v.guest_count, requiredTables: v.required_tables, headSeatsUsed: v.head_seats_used, isExceptional: v.is_exceptional, assignmentMode: v.assignment_mode };
}
export function adaptConfiguration(v: ConfigurationDTO): PublicConfiguration {
  return { ...adaptSnapshot(v), timeZone: v.time_zone, openingTime: v.opening_time, closingTime: v.closing_time, firstReservationTime: v.first_reservation_time, latestStartTime: v.latest_start_time, durationMinutes: v.duration_minutes, slotMinutes: v.slot_minutes, minimumAdvanceMinutes: v.minimum_advance_minutes, minGuests: v.min_guests, maxGuests: v.max_guests, totalChairs: v.total_chairs, maxReservationsPerSlot: v.max_reservations_per_slot, tables: v.tables.map(adaptTable) };
}
export function adaptTables(v: TablesDTO, preference: TablePreference): TablesAvailability {
  if (v.requested_assignment && (v.requested_assignment.assignment_mode !== preference.kind || (preference.kind === "specific" && !v.requested_assignment.table_ids.includes(preference.tableId)))) invalid();
  return { ...adaptSnapshot(v), date: v.date, time: v.time, guestCount: v.guest_count, preference, tables: v.tables.map(t => ({ ...adaptTable(t), available: t.available })), assignmentReason: v.assignment_reason, automaticAssignment: adaptAssignment(v.automatic_assignment), requestedAssignment: adaptAssignment(v.requested_assignment) };
}
export class ReservationAPI {
  transport: APIClient;
  csrf = "";
  private bootstrap: Promise<PublicConfiguration> | null = null;
  constructor(transport = new APIClient()) { this.transport = transport; }
  configuration(): Promise<PublicConfiguration> {
    if (this.bootstrap) return this.bootstrap;
    this.bootstrap = this.transport.request("restaurant/configuration/", decodeConfiguration).then(dto => {
      this.csrf = dto.csrf_token;
      return adaptConfiguration(dto);
    }).finally(() => { this.bootstrap = null; });
    return this.bootstrap;
  }
  slots(date: string, guestCount: number, signal?: AbortSignal) {
    return this.transport.request(`availability/slots/?${new URLSearchParams({ date, guest_count: String(guestCount) })}`, decodeSlots, { signal }).then(dto => {
      if (dto.date !== date || dto.guest_count !== guestCount) throw new ReservationAPIError("protocol");
      return { ...adaptSnapshot(dto), date: dto.date, guestCount: dto.guest_count, slots: dto.slots };
    });
  }
  tables(date: string, time: string, guestCount: number, preference: TablePreference, signal?: AbortSignal) {
    const query = new URLSearchParams({ date, time, guest_count: String(guestCount), preference: preference.kind });
    if (preference.kind === "specific") query.set("table_id", String(preference.tableId));
    return this.transport.request(`availability/tables/?${query}`, decodeTables, { signal }).then(dto => {
      if (dto.date !== date || dto.time !== time || dto.guest_count !== guestCount) throw new ReservationAPIError("protocol");
      try { return adaptTables(dto, preference); } catch { throw new ReservationAPIError("protocol"); }
    });
  }
  confirm(body: string, key: string, csrf = this.csrf) { return this.transport.request("reservations/", decodeConfirmation, { body, key, csrf }); }
}
