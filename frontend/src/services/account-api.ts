/** Contratos de cuenta privados, transporte común con sesiones y CSRF. */
import { APIClient } from "./api.ts";
import { decodeConfirmation, decodeSlots, decodeTables, decodeConfiguration } from "./reservation-api.ts";
import type { ConfirmationDTO, CreateReservationDTO } from "../types/reservation-api.type.ts";
import type { ReservationStatus } from "../types/staff.type.ts";

export type CustomerProfile = { id: number; full_name: string; email: string; mobile: string; pending_email: string; email_verified: boolean; no_show_count: number };
export type AccountSession = { authenticated: boolean; csrf_token: string; user: CustomerProfile | null };
export type CustomerReservation = Omit<ConfirmationDTO, "status"> & { status: ReservationStatus; name: string; phone: string; notes: string; preference: { kind: "automatic" | "specific"; table_id: number | null }; can_modify: boolean; can_cancel: boolean; absence_corrected: boolean };
export type CustomerPage = { reservations: CustomerReservation[]; has_more: boolean; page: number; calculated_at: string };
const invalid = (): never => { throw new Error("Respuesta de cuenta incompatible."); };
const object = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : invalid();
const text = (v: unknown): string => typeof v === "string" ? v : invalid();
const bool = (v: unknown): boolean => typeof v === "boolean" ? v : invalid();
const number = (v: unknown, min = 1): number => typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : invalid();
export function decodeProfile(value: unknown): CustomerProfile {
  const v = object(value);
  return { id: number(v.id), full_name: text(v.full_name), email: text(v.email), mobile: text(v.mobile), pending_email: text(v.pending_email), email_verified: bool(v.email_verified), no_show_count: number(v.no_show_count, 0) };
}
export function decodeAccountSession(value: unknown): AccountSession {
  const v = object(value), authenticated = bool(v.authenticated), user = v.user === null ? null : decodeProfile(v.user);
  if (authenticated !== Boolean(user) || !/^[a-zA-Z0-9]{64}$/.test(text(v.csrf_token))) invalid();
  return { authenticated, user, csrf_token: text(v.csrf_token) };
}
export function decodeCustomerReservation(value: unknown): CustomerReservation {
  const v = object(value), p = object(v.preference);
  if (!["confirmed", "arrived", "completed", "cancelled", "no_show"].includes(text(v.status))) invalid();
  if (!["automatic", "specific"].includes(text(p.kind)) || (p.kind === "automatic") !== (p.table_id === null)) invalid();
  return { ...decodeConfirmation({ ...v, status: "confirmed" }), status: v.status as ReservationStatus,
    name: text(v.name), phone: text(v.phone), notes: text(v.notes), preference: { kind: p.kind as "automatic" | "specific", table_id: p.table_id === null ? null : number(p.table_id) }, can_modify: bool(v.can_modify), can_cancel: bool(v.can_cancel), absence_corrected: bool(v.absence_corrected) };
}
const message = (v: unknown) => ({ message: text(object(v).message) });
export class AccountAPI {
  transport: APIClient;
  constructor(transport = new APIClient()) { this.transport = transport; }
  session() { return this.transport.request("accounts/session/", decodeAccountSession); }
  action(path: string, values: object, csrf: string) { return this.transport.request(`accounts/${path}/`, message, { body: JSON.stringify(values), csrf }); }
  login(values: object, csrf: string) { return this.transport.request("accounts/login/", decodeAccountSession, { body: JSON.stringify(values), csrf }); }
  logout(csrf: string) { return this.transport.request("accounts/logout/", decodeAccountSession, { body: "{}", csrf }); }
  profile(values: object, csrf: string) { return this.transport.request("accounts/profile/", decodeProfile, { body: JSON.stringify(values), csrf }); }
  changePassword(values: object, csrf: string) { return this.transport.request("accounts/password-change/", decodeAccountSession, { body: JSON.stringify(values), csrf }); }
  reservations(view: "upcoming" | "history", page = 1) {
    return this.transport.request(`accounts/reservations/?${new URLSearchParams({ view, page: String(page) })}`, value => {
      const v = object(value); if (!Array.isArray(v.reservations)) return invalid();
      return { reservations: v.reservations.map(decodeCustomerReservation), has_more: bool(v.has_more), page: number(v.page), calculated_at: text(v.calculated_at) };
    });
  }
  save(id: string, action: "edit" | "cancel", body: string, key: string, csrf: string) { return this.transport.request(`accounts/reservations/${id}/${action}/`, decodeCustomerReservation, { body, key, csrf }); }
  configuration() { return this.transport.request("restaurant/configuration/", decodeConfiguration); }
  slots(date: string, guests: number, id: string, signal?: AbortSignal) { return this.transport.request(`accounts/availability/slots/?${new URLSearchParams({ date, guest_count: String(guests), reservation_id: id })}`, decodeSlots, { signal }); }
  tables(values: Pick<CreateReservationDTO, "date" | "time" | "guest_count" | "preference">, id: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ date: values.date, time: values.time, guest_count: String(values.guest_count), preference: values.preference.kind, reservation_id: id });
    if (values.preference.kind === "specific") query.set("table_id", String(values.preference.table_id));
    return this.transport.request(`accounts/availability/tables/?${query}`, decodeTables, { signal });
  }
}
