import { readFileSync } from "node:fs";
import { decodeManagerConfiguration, decodeTablePlanGeometry } from "../src/services/manager-configuration-api.ts";
import type { ConfigurationVersion } from "../src/types/manager-configuration.type.ts";

/** Fotografía del motor Python aprobado; solo para contratos y pruebas del panel. */
export const managerConfiguration = decodeManagerConfiguration(JSON.parse(readFileSync(new URL("./managerConfiguration.fixture.json", import.meta.url), "utf8")));
export const tablePlan = decodeTablePlanGeometry(JSON.parse(readFileSync(new URL("./tablePlan.fixture.json", import.meta.url), "utf8")));
export function configurationVersion(overrides: Partial<ConfigurationVersion> = {}): ConfigurationVersion {
  return { id: 1, version: 1, base_configuration_id: null, active_configuration_id: 1, status: "active", created_at: "2030-06-15T09:00:00Z", created_by: null,
    activated_at: "2030-06-15T09:00:00Z", activated_by: null, activation_reason: "Configuración inicial", configuration: structuredClone(managerConfiguration), changes: [], ...overrides };
}
export const pendingVersion = configurationVersion({ id: 2, version: 2, base_configuration_id: 1, status: "draft", activated_at: null, activated_by: null,
  activation_reason: "", created_by: { id: 8, name: "Encargado" },
  configuration: { ...structuredClone(managerConfiguration), reservation: { ...managerConfiguration.reservation, duration_minutes: 120 } },
  changes: [{ path: "reservation.duration_minutes", before: 90, after: 120 }] });
export const activatedVersion = { ...pendingVersion, active_configuration_id: 2, status: "active" as const, activated_at: "2030-06-15T10:00:00Z", activated_by: { id: 8, name: "Encargado" }, activation_reason: "Ampliar duración" };
