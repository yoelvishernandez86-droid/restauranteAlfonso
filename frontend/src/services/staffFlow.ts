/** Estado operativo en memoria: lectura incremental y una intención idempotente por operación. */
import { ReservationAPIError } from "./api.ts";
import { StaffAPI } from "./staff-api.ts";
import { reservationErrorMessage } from "../utils/reservationErrors.ts";
import type { StaffAction, StaffAgenda, StaffCreate, StaffEdit, StaffReceipt, StaffReservation, StaffSession } from "../types/staff.type.ts";

export type StaffState = {
  session: StaffSession | null; sessionStatus: "idle" | "loading" | "ready" | "error";
  agenda: StaffAgenda | null; date: string | null; loading: boolean; error: string; message: string;
  submission: "idle" | "submitting" | "uncertain" | "blocked"; retryUntil: number;
};
type Intent = { action: StaffAction; path: string; body: string; key: string; csrf: string; actorId: number; target?: StaffReservation; uncertain: boolean };
const asError = (error: unknown) => error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol");
export function staffError(error: ReservationAPIError): string {
  const messages: Record<string, string> = {
    INVALID_CREDENTIALS: "Revisa el usuario y la contraseña de personal.",
    PERMISSION_DENIED: "La sesión no tiene permiso para esta operación. Vuelve a acceder o consulta al encargado.",
    RESERVATION_CHANGED: "Otra persona ha modificado la reserva. Revisa la agenda actualizada antes de actuar.",
    INVALID_TRANSITION: "La reserva ya no admite esa operación. Revisa su estado en la agenda.",
    RESERVATION_NOT_STARTED: "Puedes registrar la ausencia a partir de la hora de la reserva.",
    NOT_FOUND: "La reserva no está disponible para esta sesión.",
  };
  return messages[error.code] ?? reservationErrorMessage(error);
}
export class StaffFlow {
  api: StaffAPI;
  private clock: () => number;
  private makeKey: () => string;
  private state: StaffState = { session: null, sessionStatus: "idle", agenda: null, date: null, loading: false, error: "", message: "", submission: "idle", retryUntil: 0 };
  private listeners = new Set<() => void>();
  private sessionTask: Promise<void> | null = null;
  private agendaTask: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private highRevision = 0;
  private pending: Intent | null = null;
  private writeTask: Promise<boolean> | null = null;
  constructor(api = new StaffAPI(), clock = () => performance.now(), makeKey: () => string = () => crypto.randomUUID()) { this.api = api; this.clock = clock; this.makeKey = makeKey; }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(patch: Partial<StaffState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  hasPending = () => this.pending !== null || this.state.submission === "submitting";
  waitSeconds = () => Math.max(0, Math.ceil((this.state.retryUntil - this.clock()) / 1000));
  private failure(error: ReservationAPIError) { this.set({ error: staffError(error), retryUntil: Math.max(this.state.retryUntil, this.clock() + error.retryAfter * 1000) }); }
  reportError = (error: ReservationAPIError) => this.failure(error);
  private cancelRead() { this.generation++; this.controller?.abort(); this.controller = null; this.agendaTask = null; }
  loadSession = (): Promise<void> => {
    if (this.pending || this.waitSeconds()) return Promise.resolve();
    if (this.sessionTask) return this.sessionTask;
    if (this.state.sessionStatus === "ready") return Promise.resolve();
    this.set({ sessionStatus: "loading", error: "" });
    this.sessionTask = this.api.session().then(session => { this.set({ session, sessionStatus: "ready" }); }).catch(error => { this.failure(asError(error)); this.set({ sessionStatus: "error" }); }).finally(() => { this.sessionTask = null; });
    return this.sessionTask;
  };
  login = async (username: string, password: string) => {
    if (this.pending || !this.state.session || this.waitSeconds() || this.state.loading) return;
    this.set({ loading: true, error: "" });
    try { const session = await this.api.login(username, password, this.state.session.csrf_token); this.highRevision = 0; this.set({ session, agenda: null, date: null }); }
    catch (error) {
      const failure = asError(error); this.failure(failure);
      if (failure.kind !== "http" || failure.code === "CSRF_FAILED") this.set({ session: null, agenda: null, sessionStatus: "error" });
    }
    finally { this.set({ loading: false }); }
  };
  logout = async () => {
    if (this.pending || !this.state.session || this.state.loading || this.waitSeconds()) return;
    this.cancelRead(); this.set({ loading: true, agenda: null, error: "", message: "" });
    try { const session = await this.api.logout(this.state.session.csrf_token); this.highRevision = 0; this.set({ session, agenda: null, message: "", date: null }); }
    catch (error) { this.failure(asError(error)); this.set({ session: null, sessionStatus: "error", date: null }); }
    finally { this.set({ loading: false }); }
  };
  setDate = (date: string) => {
    if (this.pending || this.waitSeconds()) return;
    if (!this.state.session?.user?.can_view_history && this.state.agenda && date < this.state.agenda.today) return;
    this.cancelRead(); this.set({ date: date === this.state.agenda?.today ? null : date, agenda: null, error: "", message: "" });
    void this.refresh();
  };
  refresh = (force = false): Promise<void> => {
    if (!this.state.session?.authenticated || this.pending || this.waitSeconds()) return Promise.resolve();
    if (this.agendaTask) return this.agendaTask;
    const generation = this.generation;
    const controller = new AbortController(); this.controller = controller;
    const previous = force ? null : this.state.agenda, day = this.state.date;
    this.set({ loading: true });
    this.agendaTask = this.api.agenda(day, previous, controller.signal).then(result => {
      if (generation !== this.generation) return;
      if ((day && result.date !== day) || result.availability_revision < this.highRevision || (result.unchanged && (!previous || previous.date !== result.date || previous.availability_revision !== result.availability_revision))) throw new ReservationAPIError("protocol");
      this.highRevision = result.availability_revision;
      this.set({ agenda: { ...result, reservations: result.unchanged ? previous!.reservations : result.reservations }, error: "" });
    }).catch(error => {
      if (generation !== this.generation) return;
      const failure = asError(error); this.failure(failure);
      if (failure.status === 403) this.set({ agenda: null, session: null, sessionStatus: "error" });
    }).finally(() => { if (generation === this.generation) { this.agendaTask = null; this.set({ loading: false }); } });
    return this.agendaTask;
  };
  save = (action: StaffAction, data: StaffCreate | StaffEdit | { expected_revision: number }, target?: StaffReservation): Promise<boolean> => {
    if (this.writeTask) return this.writeTask;
    if (this.pending || !this.state.session?.authenticated || this.waitSeconds()) return Promise.resolve(false);
    this.cancelRead();
    this.pending = { action, path: action === "create" ? "" : `${target!.id}/${action}/`, body: JSON.stringify(data), key: this.makeKey(), csrf: this.state.session.csrf_token, actorId: this.state.session.user!.id, target, uncertain: false };
    return this.sendPending();
  };
  retry = () => this.writeTask ?? (this.pending && this.state.submission !== "blocked" && !this.waitSeconds() ? this.sendPending() : Promise.resolve(false));
  private validateReceipt(result: StaffReceipt, intent: Intent) {
    const sent = JSON.parse(intent.body) as Partial<StaffCreate & StaffEdit>;
    const status = { create: "confirmed", edit: "confirmed", arrive: "arrived", complete: "completed", cancel: "cancelled", "no-show": "no_show" }[intent.action];
    if (result.status !== status || result.revision !== (sent.expected_revision ? sent.expected_revision + 1 : 1) || (intent.target && result.id !== intent.target.id)) throw new ReservationAPIError("protocol");
    if (intent.action === "create" && (result.origin !== sent.origin || result.created_by_id !== intent.actorId || result.customer_registered)) throw new ReservationAPIError("protocol");
    if (intent.action === "create" || intent.action === "edit") {
      const requestedTable = sent.preference?.kind === "specific" ? sent.preference.table_id : null;
      if (result.local_date !== sent.date || result.local_time !== sent.time || result.guest_count !== sent.guest_count || result.name !== sent.name || result.phone !== sent.phone || result.notes !== sent.notes || result.configuration_id !== sent.expected_configuration_id || (requestedTable !== null && !result.tables.some(t => t.id === requestedTable))) throw new ReservationAPIError("protocol");
    }
  }
  private sendPending(): Promise<boolean> {
    const intent = this.pending!;
    this.set({ submission: "submitting", error: "", message: "", loading: false });
    this.writeTask = this.api.operate(intent.path, intent.body, intent.key, intent.csrf).then(async result => {
      this.validateReceipt(result, intent);
      this.pending = null;
      const messages = { create: "Reserva registrada", edit: "Reserva modificada", arrive: "Llegada registrada", complete: "Visita finalizada", "no-show": "Ausencia registrada", cancel: "Reserva cancelada" };
      this.set({ message: `${messages[intent.action]}.`, ...(intent.action === "create" || intent.action === "edit" ? { date: result.local_date === this.state.agenda?.today ? null : result.local_date } : {}) });
      await this.refresh(true);
      this.set({ submission: "idle" });
      return true;
    }).catch(async error => {
      const failure = asError(error); this.failure(failure);
      const definitive = failure.kind === "http" && [400, 403, 404, 409, 429].includes(failure.status);
      if (intent.uncertain || !definitive || failure.code === "IDEMPOTENCY_KEY_REUSED") {
        intent.uncertain = true;
        const blocked = failure.status === 403 || failure.code === "IDEMPOTENCY_KEY_REUSED";
        this.set({ submission: blocked ? "blocked" : "uncertain", error: blocked ? "No se puede recuperar esta operación con seguridad. Consulta al encargado antes de registrarla de nuevo." : "La operación puede haberse guardado. Repite la misma operación para comprobarlo. No cierres ni recargues esta página." });
      } else {
        this.pending = null;
        if (failure.status !== 429) { const message = this.state.error; await this.refresh(true); this.set({ error: message }); }
        this.set({ submission: "idle" });
      }
      return false;
    }).finally(() => { this.writeTask = null; });
    return this.writeTask;
  }
}
export const staffFlow = new StaffFlow();
