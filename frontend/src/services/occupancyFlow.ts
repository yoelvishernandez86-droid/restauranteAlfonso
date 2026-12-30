/** Una intención por tablet; conserva cuerpo, clave y actor tras una respuesta perdida. */
import { ReservationAPIError } from "./api.ts";
import { OccupancyAPI } from "./occupancy-api.ts";
import type { Floor, Occupancy } from "./occupancy-api.ts";
import type { StaffSession } from "../types/staff.type.ts";
import { staffFlow } from "./staffFlow.ts";

type Intent = { path: string; body: string; key: string; csrf: string; actor: number; uncertain: boolean };
type State = { floor: Floor | null; loading: boolean; busy: boolean; pending: boolean; uncertain: boolean; blocked: boolean; error: string; code: string; message: string; retryUntil: number };
export function occupancyError(error: ReservationAPIError) {
  const messages: Record<string, string> = {
    OCCUPANCY_CHANGED: "Otra tablet ha modificado la ocupación. Actualiza el plano antes de actuar.",
    OCCUPANCY_TABLE_OCCUPIED: "Una de las mesas ya está ocupada. Revisa el plano.",
    OCCUPANCY_CONFLICT: "La estimación entra en conflicto con reservas. Reduce la duración o confirma un sobrepaso real de la ocupación existente.",
    OCCUPANCY_ESTIMATE_REQUIRED: "La estimación ha vencido. Indica un final nuevo o libera las mesas.",
    CONFIGURATION_CHANGED: "La configuración ha cambiado. Actualiza el plano.",
    NO_VALID_COMBINATION: "Las mesas elegidas no admiten esos comensales según las capacidades configuradas.",
    INSUFFICIENT_CHAIRS: "No quedan sillas suficientes para esa ocupación.",
    INVALID_GUEST_COUNT: "Revisa el número de comensales.",
    PERMISSION_DENIED: "Se ha perdido el acceso de la tablet. Comprueba la sesión o pide al encargado que la autorice.",
  };
  const fields = Object.values(error.fields).flatMap(v => Array.isArray(v) ? v.map(i => i.message) : []);
  return messages[error.code] ?? (fields.join(" ") || "No se pudo completar la operación de ocupación. Comprueba la conexión.");
}
export class OccupancyFlow {
  private state: State = { floor: null, loading: false, busy: false, pending: false, uncertain: false, blocked: false, error: "", code: "", message: "", retryUntil: 0 };
  private listeners = new Set<() => void>();
  private session: StaffSession | null = null;
  private intent: Intent | null = null;
  private read: Promise<void> | null = null;
  private generation = 0;
  private controller: AbortController | null = null;
  api: OccupancyAPI;
  constructor(api = new OccupancyAPI()) { this.api = api; }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  hasPending = () => this.intent !== null;
  private set(patch: Partial<State>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  waitSeconds = () => Math.max(0, Math.ceil((this.state.retryUntil - performance.now()) / 1000));
  bindSession = (session: StaffSession | null) => {
    if (session?.user?.id !== this.session?.user?.id || !session?.authenticated) {
      this.generation++; this.controller?.abort(); this.read = null;
      this.set({ floor: null, loading: false });
    }
    this.session = session;
    if (this.intent) {
      const same = session?.authenticated && session.user?.id === this.intent.actor;
      if (same) this.intent.csrf = session.csrf_token;
      this.set({ blocked: !same || this.state.code === "IDEMPOTENCY_KEY_REUSED" });
    }
  };
  private failure(error: unknown) {
    const e = error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol");
    this.set({ error: occupancyError(e), code: e.code, retryUntil: Math.max(this.state.retryUntil, performance.now() + e.retryAfter * 1000) });
    if (e.status === 403) { this.bindSession(null); staffFlow.reportError(e); }
    return e;
  }
  load = (): Promise<void> => {
    if (this.intent || !this.session?.authenticated || this.waitSeconds()) return Promise.resolve();
    if (this.read) return this.read;
    const generation = this.generation;
    const controller = new AbortController(); this.controller = controller;
    this.set({ loading: true });
    this.read = this.api.floor(controller.signal).then(floor => {
      if (generation !== this.generation) return;
      if (this.state.floor && floor.availability_revision < this.state.floor.availability_revision) throw new ReservationAPIError("protocol");
      this.set({ floor, error: "", code: "" });
    }).catch(error => { if (generation === this.generation) this.failure(error); })
      .finally(() => { if (generation === this.generation) { this.read = null; this.set({ loading: false }); } });
    return this.read;
  };
  save = async (path: string, values: object): Promise<boolean> => {
    if (this.intent || !this.session?.user || this.waitSeconds()) return false;
    this.generation++; this.controller?.abort(); this.read = null;
    this.intent = { path, body: JSON.stringify(values), key: crypto.randomUUID(), csrf: this.session.csrf_token, actor: this.session.user.id, uncertain: false };
    this.set({ pending: true, blocked: false, loading: false });
    return this.send();
  };
  retry = () => this.state.uncertain && !this.state.blocked ? this.send() : Promise.resolve(false);
  private verify(result: Occupancy, intent: Intent) {
    const sent = JSON.parse(intent.body), target = intent.path.split("/")[0];
    if (this.session?.user?.id !== intent.actor || (!target && result.created_by_id !== intent.actor)
        || (target && result.id !== target) || result.revision !== (sent.expected_revision ? sent.expected_revision + 1 : 1)
        || (intent.path.endsWith("release/") ? result.ended_at === null : result.ended_at !== null)
        || (sent.guest_count && result.guest_count !== sent.guest_count)
        || (sent.table_ids && JSON.stringify(result.table_ids) !== JSON.stringify(sent.table_ids))
        || (sent.estimated_end_at && Date.parse(result.estimated_end_at) !== Date.parse(sent.estimated_end_at))
        || (sent.expected_configuration_id && result.configuration_id !== sent.expected_configuration_id)
        || (!target && result.reservation_id !== (sent.reservation_id ?? null))) throw new ReservationAPIError("protocol", 201);
  }
  private async send(): Promise<boolean> {
    const intent = this.intent;
    if (!intent || this.state.busy || this.session?.user?.id !== intent.actor || this.waitSeconds()) return false;
    this.set({ busy: true, error: "", code: "", message: "" });
    try {
      const result = await this.api.command(intent.path, intent.body, intent.key, intent.csrf);
      this.verify(result, intent);
      this.intent = null;
      this.set({ pending: false, uncertain: false, blocked: false, floor: null, message: result.ended_at ? "Mesas liberadas." : "Ocupación guardada." });
      await this.load();
      return true;
    } catch (error) {
      const e = this.failure(error), definitive = e.kind === "http" && [400, 403, 404, 409, 429].includes(e.status);
      if (intent.uncertain || !definitive || e.code === "IDEMPOTENCY_KEY_REUSED") {
        intent.uncertain = true;
        this.set({ uncertain: true, blocked: e.status === 403 || e.code === "IDEMPOTENCY_KEY_REUSED", error: "La operación puede haberse guardado. Conservamos cuerpo y clave. Comprueba la sesión de esta tablet y repite la misma operación; no registres otra ocupación." });
      } else { this.intent = null; this.set({ pending: false }); }
      return false;
    } finally { this.set({ busy: false }); }
  }
}
export const occupancyFlow = new OccupancyFlow();
