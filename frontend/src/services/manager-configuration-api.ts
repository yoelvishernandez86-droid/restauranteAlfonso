/** Contratos privados de configuración, sin ejecutar reglas del motor en el navegador. */
import { APIClient } from "./api.ts";
import type { AssignmentSettings, ConfigurationAuthor, ConfigurationHistory, ConfigurationState, ConfigurationTable, ConfigurationValidation, ConfigurationVersion, ManagerConfiguration, PlanRectangle, ReservationSettings, TablePlanGeometry } from "../types/manager-configuration.type.ts";

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object");
  return value as Record<string, unknown>;
};
const text = (value: unknown) => { if (typeof value !== "string") throw new Error("string"); return value; };
const number = (value: unknown) => { if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("number"); return value; };
const integer = (value: unknown, min = 1): number => { const result = number(value); if (!Number.isSafeInteger(result) || result < min) throw new Error("integer"); return result; };
const bool = (value: unknown) => { if (typeof value !== "boolean") throw new Error("boolean"); return value; };
const list = <T>(value: unknown, decode: (item: unknown) => T): T[] => { if (!Array.isArray(value)) throw new Error("array"); return value.map(decode); };
const date = (value: unknown) => { const result = text(value); if (!Number.isFinite(Date.parse(result))) throw new Error("date"); return result; };
const author = (value: unknown): ConfigurationAuthor => { if (value === null) return null; const v = record(value); return { id: integer(v.id), name: text(v.name) }; };

export function decodeManagerConfiguration(value: unknown): ManagerConfiguration {
  const v = record(value), r = record(v.reservation), a = record(v.assignment);
  const reservation = {
    time_zone: text(r.time_zone), opening_time: text(r.opening_time), first_reservation_time: text(r.first_reservation_time),
    closing_time: text(r.closing_time), latest_start_time: text(r.latest_start_time), minimum_advance_minutes: integer(r.minimum_advance_minutes, 0),
    allow_indoor_head_seats_as_last_resort: bool(r.allow_indoor_head_seats_as_last_resort),
  } as ReservationSettings;
  for (const key of ["slot_minutes", "duration_minutes", "max_reservations_per_slot", "max_guests", "total_chairs"] as const) reservation[key] = integer(r[key]);
  const assignment = {} as AssignmentSettings;
  for (const key of ["terrace_three_table_alternatives", "terrace_three_person_priority", "terrace_small_table_priority", "interior_table_order", "interior_reverse_order_origins"] as const) assignment[key] = list(a[key], item => integer(item));
  for (const key of ["terrace_preferred_sequences", "terrace_origin_two_sequences", "terrace_pair_tables"] as const) assignment[key] = list(a[key], row => list(row, item => integer(item)));
  assignment.terrace_eight_person_preferences = Object.fromEntries(Object.entries(record(a.terrace_eight_person_preferences)).map(([key, row]) => [key, list(row, item => integer(item))]));
  for (const key of ["seats_per_table", "single_table_capacity", "single_table_head_seats", "group_head_seats"] as const) assignment[key] = integer(a[key], key.includes("head_seats") ? 0 : 1);
  const tables = list<ConfigurationTable>(v.tables, item => {
    const t = record(item), zone = text(t.zone); if (zone !== "terraza" && zone !== "interior") throw new Error("zone");
    return { id: integer(t.id), number: integer(t.number), zone, normal_chair_count: integer(t.normal_chair_count), x: number(t.x), y: number(t.y) };
  });
  return { reservation, tables, assignment };
}
export function decodeConfigurationVersion(value: unknown): ConfigurationVersion {
  const v = record(value), status = text(v.status);
  if (!["active", "draft", "superseded"].includes(status)) throw new Error("status");
  const activeId = integer(v.active_configuration_id), id = integer(v.id);
  if ((status === "active") !== (id === activeId) || (status === "draft") !== (v.activated_at === null)) throw new Error("activation");
  return { id, version: integer(v.version), base_configuration_id: v.base_configuration_id === null ? null : integer(v.base_configuration_id), active_configuration_id: activeId,
    status: status as ConfigurationVersion["status"], created_at: date(v.created_at), created_by: author(v.created_by),
    activated_at: v.activated_at === null ? null : date(v.activated_at), activated_by: author(v.activated_by), activation_reason: text(v.activation_reason),
    configuration: decodeManagerConfiguration(v.configuration), changes: list(v.changes, item => { const c = record(item); if (!("before" in c) || !("after" in c)) throw new Error("change"); return { path: text(c.path), before: c.before, after: c.after }; }),
  };
}
export function decodeTablePlanGeometry(value: unknown): TablePlanGeometry {
  const v = record(value), zones = record(v.zones), viewports = record(v.viewports);
  const rectangle = (item: unknown): PlanRectangle => { const r = record(item); return { left: number(r.left), top: number(r.top), right: number(r.right), bottom: number(r.bottom) }; };
  return { footprint: rectangle(v.footprint), zones: { interior: rectangle(zones.interior), terraza: rectangle(zones.terraza) },
    viewports: { desktop: rectangle(viewports.desktop), interior: rectangle(viewports.interior), terraza: rectangle(viewports.terraza) } };
}
export function decodeConfigurationState(value: unknown): ConfigurationState {
  const v = record(value), active = decodeConfigurationVersion(v.active);
  if (active.status !== "active") throw new Error("active");
  return { active, table_identities: list(v.table_identities, item => { const t = record(item); return { engine_id: integer(t.engine_id), number: integer(t.number) }; }), table_plan: decodeTablePlanGeometry(v.table_plan) };
}
export function decodeConfigurationHistory(value: unknown): ConfigurationHistory {
  const v = record(value); return { versions: list(v.versions, decodeConfigurationVersion), page: integer(v.page), has_more: bool(v.has_more) };
}
export function decodeConfigurationValidation(value: unknown): ConfigurationValidation {
  const v = record(value), conflicts = list(v.conflicts, item => {
    const c = record(item);
    if (c.viewport !== undefined && c.viewport !== "desktop" && c.viewport !== "mobile") throw new Error("viewport");
    return { rule: text(c.rule), ...(c.reservation === undefined ? {} : { reservation: text(c.reservation) }),
      ...(c.occupancy_id === undefined ? {} : { occupancy_id: text(c.occupancy_id) }),
      ...(c.table_id === undefined ? {} : { table_id: integer(c.table_id) }), ...(c.other_table_id === undefined ? {} : { other_table_id: integer(c.other_table_id) }),
      ...(c.viewport === undefined ? {} : { viewport: c.viewport as "desktop" | "mobile" }),
      ...(c.date === undefined ? {} : { date: text(c.date) }), ...(c.minute === undefined ? {} : { minute: integer(c.minute, 0) }),
      ...(c.at_microseconds === undefined ? {} : { at_microseconds: number(c.at_microseconds) }) };
  });
  const compatible = bool(v.compatible); if (compatible !== (conflicts.length === 0)) throw new Error("compatible");
  return { version_id: integer(v.version_id), active_version_id: integer(v.active_version_id), checked_at: date(v.checked_at), compatible, conflicts };
}
export class ManagerConfigurationAPI {
  readonly transport: APIClient;
  constructor(transport = new APIClient()) { this.transport = transport; }
  state() { return this.transport.request("manager/configurations/", decodeConfigurationState); }
  history(page = 1) { return this.transport.request(`manager/configurations/history/?page=${page}`, decodeConfigurationHistory); }
  detail(id: number) { return this.transport.request(`manager/configurations/${id}/`, decodeConfigurationVersion); }
  prepare(configuration: ManagerConfiguration, active: number, csrf: string) {
    return this.transport.request("manager/configurations/", decodeConfigurationVersion, { csrf, body: JSON.stringify({ configuration, expected_active_version_id: active }) });
  }
  validate(id: number, active: number, csrf: string) {
    return this.transport.request(`manager/configurations/${id}/validate/`, decodeConfigurationValidation, { csrf, body: JSON.stringify({ expected_active_version_id: active }) });
  }
  activate(id: number, body: string, csrf: string) { return this.transport.request(`manager/configurations/${id}/activate/`, decodeConfigurationVersion, { csrf, body }); }
}
