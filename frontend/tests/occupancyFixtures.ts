import type { Floor, Occupancy } from "../src/services/occupancy-api.ts";
export const floorFixture: Floor = { configuration_id: 1, availability_revision: 2, calculated_at: "2030-06-15T09:00:00Z", time_zone: "Atlantic/Canary", default_duration_minutes: 90,
  tables: [{ id: 1, number: 1, zone: "terraza", x: 824, y: 520, normal_chair_count: 2, state: "free", occupancy_id: null, next_reservation_id: null },
    { id: 2, number: 2, zone: "terraza", x: 720, y: 520, normal_chair_count: 2, state: "free", occupancy_id: null, next_reservation_id: null },
    { id: 11, number: 11, zone: "interior", x: 352, y: 488, normal_chair_count: 2, state: "free", occupancy_id: null, next_reservation_id: null }],
  occupancies: [], reservations: [], alerts: [] };
export const occupancyFixture: Occupancy = { id: "5dc6f572-2d48-4a56-a2e4-e225f1ee7384", revision: 1, configuration_id: 1, reservation_id: null,
  guest_count: 2, table_ids: [1], zone: "terraza", started_at: "2030-06-15T09:00:00Z", estimated_end_at: "2030-06-15T10:30:00Z", ended_at: null,
  overdue: false, created_by_id: 8, updated_at: "2030-06-15T09:00:00Z" };
export function withOccupancy(row = occupancyFixture): Floor {
  return { ...structuredClone(floorFixture), availability_revision: 3, occupancies: [structuredClone(row)],
    tables: floorFixture.tables.map(t => row.table_ids.includes(t.id) ? { ...t, state: "occupied", occupancy_id: row.id } : { ...t }) };
}
