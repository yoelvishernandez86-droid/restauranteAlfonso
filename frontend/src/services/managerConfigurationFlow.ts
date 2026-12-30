/** Conserva una activación incierta para poder consultar su versión sin duplicarla. */
import { ReservationAPIError } from "./api.ts";
import { ManagerConfigurationAPI } from "./manager-configuration-api.ts";
import type { ConfigurationVersion } from "../types/manager-configuration.type.ts";

export function configurationError(error: unknown): string {
  if (!(error instanceof ReservationAPIError)) return "No se pudo completar la operación de configuración.";
  const messages: Record<string, string> = {
    CONFIGURATION_CHANGED: "La configuración activa ha cambiado. Consulta la versión actual y prepara de nuevo los cambios.",
    CONFIGURATION_INCOMPATIBLE: "Revisa los conflictos con reservas existentes y la distribución de mesas. Vuelve a validar los cambios.",
    TABLE_IDENTITY_CHANGED: "Una mesa existente debe conservar su identificador y número, incluso si se retiró del inventario.",
    CONFIGURATION_ALREADY_ACTIVATED: "Esta versión ya fue activada. Prepara una nueva versión desde la configuración actual.",
    PERMISSION_DENIED: "La sesión no tiene permiso para configurar el restaurante. Vuelve a identificarte.",
    CSRF_FAILED: "Vuelve a comprobar la sesión antes de continuar.",
    RATE_LIMITED: "Se ha alcanzado el límite de solicitudes. Espera antes de volver a intentarlo.",
  };
  const fieldMessages = (value: unknown): string[] => {
    if (!value || typeof value !== "object") return [];
    if ("message" in value && typeof value.message === "string") return [value.message];
    return Object.values(value).flatMap(fieldMessages);
  };
  return messages[error.code] ?? (fieldMessages(error.fields).join(" ") || "No se pudo consultar o guardar la configuración. Comprueba la conexión e inténtalo de nuevo.");
}
type Intent = { versionId: number; actorId: number; body: string };
type State = { intent: Intent | null; busy: boolean; uncertain: boolean; result: ConfigurationVersion | null; obsolete: ConfigurationVersion | null; error: string };
export class ManagerConfigurationFlow {
  private state: State = { intent: null, busy: false, uncertain: false, result: null, obsolete: null, error: "" };
  private listeners = new Set<() => void>();
  readonly api: ManagerConfigurationAPI;
  constructor(api = new ManagerConfigurationAPI()) { this.api = api; }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  hasPending = () => this.state.intent !== null;
  clearResult = () => { if (!this.state.intent) this.set({ result: null, obsolete: null, error: "" }); };
  private set(patch: Partial<State>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  activate = async (versionId: number, activeId: number, reason: string, actorId: number, csrf: string) => {
    if (this.state.intent || !reason.trim()) return;
    this.set({ intent: { versionId, actorId, body: JSON.stringify({ expected_active_version_id: activeId, confirmed: true, reason: reason.trim() }) }, result: null, obsolete: null });
    await this.send(actorId, csrf);
  };
  retry = (actorId: number, csrf: string) => this.state.uncertain ? this.send(actorId, csrf) : Promise.resolve();
  private async send(actorId: number, csrf: string) {
    const intent = this.state.intent;
    if (!intent || intent.actorId !== actorId || this.state.busy) return;
    const wasUncertain = this.state.uncertain;
    this.set({ busy: true, error: "" });
    try {
      const result = await this.api.activate(intent.versionId, intent.body, csrf);
      if (result.id !== intent.versionId || result.status !== "active" || !result.activated_at) throw new ReservationAPIError("protocol", 201);
      this.set({ intent: null, uncertain: false, result });
    } catch (error) {
      const definitive = error instanceof ReservationAPIError && error.kind === "http" && [400, 403, 404, 409, 429].includes(error.status);
      this.set({ error: configurationError(error), uncertain: wasUncertain || !definitive, ...(!wasUncertain && definitive ? { intent: null } : {}) });
      // Un 409 no distingue una versión nunca activada de una ya sustituida.
      // Solo la fotografía del servidor puede resolver un intento previo incierto.
      if (wasUncertain && error instanceof ReservationAPIError && error.code === "CONFIGURATION_CHANGED") {
        try { await this.readOutcome(intent); }
        catch (checkError) { this.set({ error: configurationError(checkError), uncertain: true }); }
      }
    } finally { this.set({ busy: false }); }
  }
  private async readOutcome(intent: Intent) {
    const result = await this.api.detail(intent.versionId);
    if (result.id !== intent.versionId || result.base_configuration_id !== JSON.parse(intent.body).expected_active_version_id) throw new ReservationAPIError("protocol");
    if (result.activated_at) this.set({ intent: null, uncertain: false, result, error: "" });
    else if (result.status === "draft" && result.base_configuration_id !== result.active_configuration_id)
      this.set({ intent: null, uncertain: false, result: null, obsolete: result, error: "" });
    else this.set({ uncertain: true, error: "La versión continúa pendiente. Puedes repetir la activación original con la misma versión y motivo." });
  }
  check = async (actorId: number) => {
    const intent = this.state.intent;
    if (!intent || intent.actorId !== actorId || this.state.busy) return;
    this.set({ busy: true, error: "" });
    try {
      await this.readOutcome(intent);
    } catch (error) { this.set({ error: configurationError(error), uncertain: true }); }
    finally { this.set({ busy: false }); }
  };
}
export const managerConfigurationFlow = new ManagerConfigurationFlow();
