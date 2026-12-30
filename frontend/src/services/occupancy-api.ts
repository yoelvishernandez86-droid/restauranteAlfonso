import { APIClient } from "./api.ts";

export type Occupancy = { id: string; revision: number; configuration_id: number; reservation_id: string | null; guest_count: number;
  table_ids: number[]; zone: "terraza" | "interior"; started_at: string; estimated_end_at: string; ended_at: string | null;
  overdue: boolean; created_by_id: number | null; updated_at: string };
export type FloorReservation = { id: string; revision: number; name: string; confirmation_code: string; guest_count: number; starts_at: string; ends_at: string; table_ids: number[] };
export type FloorTable = { id: number; number: number; zone: "terraza" | "interior"; x: number; y: number; normal_chair_count: number;
  state: "free" | "occupied" | "reserved" | "risk"; occupancy_id: string | null; next_reservation_id: string | null };
export type Floor = { configuration_id: number; availability_revision: number; calculated_at: string; time_zone: string;
  default_duration_minutes: number; tables: FloorTable[]; occupancies: Occupancy[]; reservations: FloorReservation[];
  alerts: { rule: string; table_id?: number; occupancy_id?: string; reservation_id?: string }[] };

const obj = (v: unknown): Record<string, unknown> => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("object"); return v as Record<string, unknown>; };
const text = (v: unknown) => { if (typeof v !== "string") throw new Error("string"); return v; };
const num = (v: unknown) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("number"); return v; };
const int = (v: unknown) => { const n = num(v); if (!Number.isSafeInteger(n) || n < 1) throw new Error("integer"); return n; };
const bool = (v: unknown) => { if (typeof v !== "boolean") throw new Error("boolean"); return v; };
const date = (v: unknown) => { const s = text(v); if (!Number.isFinite(Date.parse(s))) throw new Error("date"); return s; };
const uuid = (v: unknown) => { const s = text(v); if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s)) throw new Error("uuid"); return s; };
const nullable = <T>(v: unknown, decode: (v: unknown) => T) => v === null ? null : decode(v);
const list = <T>(v: unknown, decode: (v: unknown) => T): T[] => { if (!Array.isArray(v)) throw new Error("array"); return v.map(decode); };
const ids = (v: unknown) => { const a = list(v, int); if (!a.length || new Set(a).size !== a.length) throw new Error("ids"); return a; };
const zone = (v: unknown): "terraza" | "interior" => { if (v !== "terraza" && v !== "interior") throw new Error("zone"); return v; };

export function decodeOccupancy(value: unknown): Occupancy {
  const v = obj(value), started_at = date(v.started_at), estimated_end_at = date(v.estimated_end_at), ended_at = nullable(v.ended_at, date);
  if (Date.parse(estimated_end_at) <= Date.parse(started_at) || (ended_at && Date.parse(ended_at) < Date.parse(started_at))) throw new Error("interval");
  return { id: uuid(v.id), revision: int(v.revision), configuration_id: int(v.configuration_id), reservation_id: nullable(v.reservation_id, uuid),
    guest_count: int(v.guest_count), table_ids: ids(v.table_ids), zone: zone(v.zone), started_at, estimated_end_at, ended_at,
    overdue: bool(v.overdue), created_by_id: nullable(v.created_by_id, int), updated_at: date(v.updated_at) };
}
export function decodeFloor(value: unknown): Floor {
  const v = obj(value), occupancies = list(v.occupancies, decodeOccupancy);
  const tables = list<FloorTable>(v.tables, raw => {
    const t = obj(raw), state = text(t.state); if (!["free", "occupied", "reserved", "risk"].includes(state)) throw new Error("state");
    return { id: int(t.id), number: int(t.number), zone: zone(t.zone), x: num(t.x), y: num(t.y), normal_chair_count: int(t.normal_chair_count),
      state: state as FloorTable["state"], occupancy_id: nullable(t.occupancy_id, uuid), next_reservation_id: nullable(t.next_reservation_id, uuid) };
  });
  const reservations = list(v.reservations, raw => { const r = obj(raw); return { id: uuid(r.id), revision: int(r.revision), name: text(r.name), confirmation_code: text(r.confirmation_code), guest_count: int(r.guest_count), starts_at: date(r.starts_at), ends_at: date(r.ends_at), table_ids: ids(r.table_ids) }; });
  if (new Set(tables.map(t => t.id)).size !== tables.length || occupancies.some(o => o.ended_at !== null || o.table_ids.some(id => !tables.some(t => t.id === id && t.occupancy_id === o.id)))
      || tables.some(t => t.occupancy_id && !occupancies.some(o => o.id === t.occupancy_id && o.table_ids.includes(t.id)))) throw new Error("projection");
  return { configuration_id: int(v.configuration_id), availability_revision: int(v.availability_revision), calculated_at: date(v.calculated_at), time_zone: text(v.time_zone),
    default_duration_minutes: int(v.default_duration_minutes), tables, occupancies, reservations,
    alerts: list(v.alerts, raw => { const a = obj(raw); return { rule: text(a.rule), ...(a.table_id === undefined ? {} : { table_id: int(a.table_id) }),
      ...(a.occupancy_id === undefined ? {} : { occupancy_id: uuid(a.occupancy_id) }), ...(a.reservation_id === undefined ? {} : { reservation_id: uuid(a.reservation_id) }) }; }) };
}
export class OccupancyAPI {
  transport: APIClient;
  constructor(transport = new APIClient()) { this.transport = transport; }
  floor(signal?: AbortSignal) { return this.transport.request("staff/floor/", decodeFloor, { signal }); }
  command(path: string, body: string, key: string, csrf: string) { return this.transport.request(`staff/occupancies/${path}`, decodeOccupancy, { body, key, csrf }); }
}
