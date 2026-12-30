/** Geometría de presentación recibida de Django; no calcula asignaciones. */
import type { ConfigurationConflict, ConfigurationTable, PlanRectangle, TablePlanGeometry } from "../types/manager-configuration.type.ts";

const contains = (outer: PlanRectangle, inner: PlanRectangle) => outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom;
const overlaps = (a: PlanRectangle, b: PlanRectangle) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
function bounds(table: Pick<ConfigurationTable, "x" | "y">, plan: TablePlanGeometry): PlanRectangle {
  return { left: table.x - plan.footprint.left, right: table.x + plan.footprint.right, top: table.y - plan.footprint.top, bottom: table.y + plan.footprint.bottom };
}
export function tableLayoutConflicts(tables: ConfigurationTable[], plan: TablePlanGeometry): ConfigurationConflict[] {
  const conflicts: ConfigurationConflict[] = [], positioned: { table: ConfigurationTable; rectangle: PlanRectangle }[] = [];
  for (const table of tables) {
    if (!plan.zones[table.zone] || !Number.isFinite(table.x) || !Number.isFinite(table.y)) { conflicts.push({ rule: "TABLE_POSITION_INVALID", table_id: table.id }); continue; }
    const rectangle = bounds(table, plan);
    if (!contains(plan.zones[table.zone], rectangle)) conflicts.push({ rule: "TABLE_OUTSIDE_ZONE", table_id: table.id });
    for (const viewport of ["desktop", table.zone] as const) if (!contains(plan.viewports[viewport], rectangle))
      conflicts.push({ rule: "TABLE_NOT_VISIBLE", table_id: table.id, viewport: viewport === "desktop" ? "desktop" : "mobile" });
    positioned.push({ table, rectangle });
  }
  for (let i = 0; i < positioned.length; i++) for (let j = i + 1; j < positioned.length; j++) if (overlaps(positioned[i].rectangle, positioned[j].rectangle))
    conflicts.push({ rule: "TABLE_OVERLAP", table_id: positioned[i].table.id, other_table_id: positioned[j].table.id });
  return conflicts;
}

export function freeTablePosition(tables: ConfigurationTable[], zone: ConfigurationTable["zone"], plan: TablePlanGeometry): { x: number; y: number } | null {
  const area = plan.zones[zone], f = plan.footprint, gap = 2;
  const xs = new Set([area.left + f.left, area.right - f.right]);
  const ys = new Set([area.top + f.top, area.bottom - f.bottom]);
  // Candidatos junto a los límites y a las figuras existentes, dejando espacio.
  for (const table of tables) if (Number.isFinite(table.x) && Number.isFinite(table.y)) {
    xs.add(table.x + f.right + gap + f.left); xs.add(table.x - f.left - gap - f.right);
    ys.add(table.y + f.bottom + gap + f.top); ys.add(table.y - f.top - gap - f.bottom);
  }
  for (const y of [...ys].sort((a, b) => a - b)) for (const x of [...xs].sort((a, b) => a - b)) {
    const rectangle = bounds({ x, y }, plan);
    if (contains(area, rectangle) && contains(plan.viewports.desktop, rectangle) && contains(plan.viewports[zone], rectangle)
      && !tables.some(table => overlaps(rectangle, bounds(table, plan)))) return { x, y };
  }
  return null;
}
