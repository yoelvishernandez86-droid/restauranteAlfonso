/** Solo transforma texto de formularios; las reglas se validan en Django. */
import type { AssignmentSettings } from "../types/manager-configuration.type.ts";

export const listRuleLabels = {
  terrace_three_table_alternatives: "Alternativas de tres mesas en terraza",
  terrace_three_person_priority: "Prioridad para tres personas en terraza",
  terrace_small_table_priority: "Prioridad para grupos pequeños en terraza",
  interior_table_order: "Orden de mesas del interior",
  interior_reverse_order_origins: "Orígenes con orden inverso en interior",
  terrace_preferred_sequences: "Secuencias preferidas de terraza",
  terrace_origin_two_sequences: "Secuencias desde la segunda mesa de terraza",
  terrace_pair_tables: "Parejas de mesas de terraza",
  terrace_eight_person_preferences: "Preferencias para ocho personas en terraza",
} as const;
export type ListRule = keyof typeof listRuleLabels;
export type RuleText = Record<ListRule, string>;
export const nestedRules = new Set<ListRule>(["terrace_preferred_sequences", "terrace_origin_two_sequences", "terrace_pair_tables"]);
export function formatRules(assignment: AssignmentSettings): RuleText {
  return Object.fromEntries((Object.keys(listRuleLabels) as ListRule[]).map(key => {
    const value = assignment[key];
    return [key, key === "terrace_eight_person_preferences" ? Object.entries(value).map(([id, ids]) => `${id}: ${(ids as number[]).join(", ")}`).join("\n")
      : nestedRules.has(key) ? (value as number[][]).map(row => row.join(", ")).join("\n") : (value as number[]).join(", ")];
  })) as RuleText;
}
function parseIds(value: string): number[] {
  if (!value.trim()) return [];
  if (!/^\s*[1-9]\d*(?:\s*,\s*[1-9]\d*)*\s*$/.test(value)) throw new Error("Usa identificadores positivos separados por comas.");
  const ids = value.split(",").map(item => Number(item.trim()));
  if (ids.some(id => !Number.isSafeInteger(id) || id > 2147483647)) throw new Error("Un identificador está fuera de rango.");
  return ids;
}
export function parseRules(text: RuleText, base: AssignmentSettings): AssignmentSettings {
  const result = structuredClone(base);
  for (const key of Object.keys(listRuleLabels) as ListRule[]) {
    try {
      if (key === "terrace_eight_person_preferences") {
        const mapping: Record<string, number[]> = {};
        for (const row of text[key].split("\n").filter(line => line.trim())) {
          const parts = row.split(":");
          if (parts.length !== 2 || !/^[1-9]\d*$/.test(parts[0].trim())) throw new Error("Usa origen: lista de identificadores, una preferencia por línea.");
          const id = parts[0].trim();
          if (id in mapping) throw new Error("El origen no puede repetirse.");
          mapping[id] = parseIds(parts[1]);
        }
        result[key] = mapping;
      } else if (key === "terrace_preferred_sequences" || key === "terrace_origin_two_sequences" || key === "terrace_pair_tables") {
        result[key] = text[key].split("\n").filter(row => row.trim()).map(parseIds);
      } else result[key] = parseIds(text[key]);
    } catch (error) { throw new Error(`${listRuleLabels[key]}: ${error instanceof Error ? error.message : "revisa el formato"}`, { cause: error }); }
  }
  return result;
}
export const settingLabels: Record<string, string> = {
  time_zone: "Zona horaria", opening_time: "Apertura", first_reservation_time: "Primera reserva", closing_time: "Cierre", latest_start_time: "Último inicio de reserva",
  slot_minutes: "Intervalo entre franjas (minutos)", duration_minutes: "Duración de la reserva (minutos)", minimum_advance_minutes: "Antelación mínima (minutos)",
  max_reservations_per_slot: "Máximo de reservas por franja", max_guests: "Máximo de comensales por reserva", total_chairs: "Aforo compartido (sillas)",
  allow_indoor_head_seats_as_last_resort: "Permitir cabeceras en interior como último recurso",
  seats_per_table: "Plazas ordinarias por mesa agrupada", single_table_capacity: "Capacidad de una mesa individual",
  single_table_head_seats: "Cabeceras por mesa individual", group_head_seats: "Cabeceras por grupo de mesas", ...listRuleLabels,
};
export function changeLabel(path: string): string {
  if (path === "tables.order") return "Orden del inventario";
  if (path.startsWith("tables.")) return `Mesa con identificador ${path.split(".")[1]}`;
  return settingLabels[path.split(".")[1]] ?? path;
}
