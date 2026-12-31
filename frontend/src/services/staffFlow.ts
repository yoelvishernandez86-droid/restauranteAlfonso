/** Estado operativo en memoria: lectura incremental y una intención idempotente por operación. */
import { ReservationAPIError } from "./api.ts";
import { StaffAPI } from "./staff-api.ts";
import { captureConfirmationConditions, confirmedReservation, instantMicroseconds } from "../utils/confirmedReservation.ts";
import type { ConfirmationConditions, CreateReservationDTO, PublicConfiguration } from "../types/reservation-api.type.ts";
import { reservationErrorMessage } from "../utils/reservationErrors.ts";
import type { StaffAction, StaffAgenda, StaffCreate, StaffEdit, StaffReceipt, StaffReservation, StaffSession } from "../types/staff.type.ts";

export type StaffState = {
  session: StaffSession | null; sessionStatus: "idle" | "loading" | "ready" | "error";
  agenda: StaffAgenda | null; date: string | null; loading: boolean; error: string; message: string;
  submission: "idle" | "submitting" | "uncertain" | "blocked"; retryUntil: number; recovery: boolean;
};
type Intent = { action: StaffAction; path: string; body: string; key: string; csrf: string; actorId: number; original: string | null; conditions: ConfirmationConditions | null; uncertain: boolean; hardBlocked: boolean };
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
  private state: StaffState = { session: null, sessionStatus: "idle", agenda: null, date: null, loading: false, error: "", message: "", submission: "idle", retryUntil: 0, recovery: false };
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
  hasUnresolved = () => this.pending !== null;
  hidePrivateData = () => {
    if (this.state.submission === "submitting") return;
    // Ocultar no descarta ni renueva el intento idempotente pendiente.
    this.loseAccess(null, "Datos privados retirados. La operación sigue pendiente de comprobar. Comprueba la sesión o consulta al encargado antes de registrarla de nuevo. No cierres ni recargues esta página.");
  };
  waitSeconds = () => Math.max(0, Math.ceil((this.state.retryUntil - this.clock()) / 1000));
  private failure(error: ReservationAPIError) { this.set({ error: staffError(error), retryUntil: Math.max(this.state.retryUntil, this.clock() + error.retryAfter * 1000) }); }
  reportError = (error: ReservationAPIError) => { this.failure(error); if (error.status === 403) this.loseAccess(null); };
  private cancelRead() { this.generation++; this.controller?.abort(); this.controller = null; this.agendaTask = null; }
  private loseAccess(session: StaffSession | null, message?: string) {
    this.cancelRead();
    const unresolved = this.pending !== null;
    this.set({ session: session && { ...session, authenticated: false, user: null }, sessionStatus: session ? "ready" : "error", agenda: null, date: null, loading: false, message: "", recovery: unresolved, submission: unresolved ? "blocked" : "idle", error: message ?? (unresolved ? "Has perdido el acceso. La operación puede haberse guardado. Comprueba la sesión y accede con la misma cuenta para recuperar la misma solicitud. Si no puedes, consulta al encargado antes de registrarla de nuevo." : "La sesión ya no tiene acceso. Comprueba la sesión o vuelve a identificarte.") });
  }
  private acceptSession(session: StaffSession) {
    const intent = this.pending;
    if (intent) {
      if (!session.authenticated) { this.loseAccess(session); return; }
      if (session.user!.id !== intent.actorId) { this.loseAccess(session, "Hay una operación incierta de otra cuenta. Cierra sesión y accede con el mismo empleado que la inició. Consulta al encargado antes de registrar una reserva equivalente."); return; }
      // El ámbito idempotente es user:ID. Solo una comprobación explícita de la
      // MISMA identidad puede renovar CSRF tras login, manteniendo cuerpo/clave.
      intent.csrf = session.csrf_token;
      this.set({ session, sessionStatus: "ready", recovery: false, submission: intent.hardBlocked ? "blocked" : "uncertain", error: intent.hardBlocked ? "El intento no se puede recuperar con seguridad. El encargado debe comprobarlo antes de registrar una operación equivalente." : "Acceso verificado. La operación sigue incierta: repite la misma operación para recuperar su resultado, sin crear otra reserva." });
      return;
    }
    if (session.user?.id !== this.state.session?.user?.id) { this.highRevision = 0; this.cancelRead(); }
    this.set({ session, sessionStatus: "ready", recovery: false, error: "", ...(!session.authenticated ? { agenda: null, date: null, message: "" } : {}) });
  }
  loadSession = (force = false): Promise<void> => {
    if (this.waitSeconds() || this.state.loading || this.state.submission === "submitting") return Promise.resolve();
    if (this.sessionTask) return this.sessionTask;
    if (!force && this.state.sessionStatus === "ready") return Promise.resolve();
    this.set({ sessionStatus: "loading", error: "" });
    this.sessionTask = this.api.session().then(session => this.acceptSession(session)).catch(error => { this.failure(asError(error)); this.set({ sessionStatus: "error" }); }).finally(() => { this.sessionTask = null; });
    return this.sessionTask;
  };
  login = async (username: string, password: string) => {
    if (!this.state.session || this.waitSeconds() || this.state.loading || this.writeTask || this.sessionTask || (this.pending && !this.state.recovery)) return;
    this.set({ loading: true, error: "" });
    try { this.acceptSession(await this.api.login(username, password, this.state.session.csrf_token)); }
    catch (error) { const failure = asError(error); this.failure(failure); if (failure.kind !== "http" || failure.code === "CSRF_FAILED") this.loseAccess(null, staffError(failure)); }
    finally { this.set({ loading: false }); }
  };
  logout = async () => {
    if (this.state.submission === "submitting" || this.state.loading || this.sessionTask || this.waitSeconds()) return;
    this.cancelRead();
    const unresolved = this.pending !== null;
    this.set({ loading: true, session: null, sessionStatus: "loading", agenda: null, message: "", date: null, recovery: unresolved, submission: unresolved ? "blocked" : "idle" });
    try {
      const current = await this.api.session();
      const session = await this.api.logout(current.csrf_token);
      this.highRevision = 0;
      if (unresolved) this.loseAccess(session, "Sesión cerrada. La operación continúa incierta. Accede con la misma cuenta para recuperarla o consulta al encargado antes de registrarla de nuevo. No cierres ni recargues esta página.");
      else this.set({ session, sessionStatus: "ready", error: "", recovery: false });
    } catch (error) { this.failure(asError(error)); this.loseAccess(null, "No se pudo comprobar el cierre de sesión. Los datos privados se han retirado. Comprueba nuevamente la sesión antes de continuar."); }
    finally { this.set({ loading: false }); }
  };
  setDate = (date: string) => {
    if (this.hasPending() || this.waitSeconds()) return;
    if (!this.state.session?.user?.can_view_history && this.state.agenda && date < this.state.agenda.today) return;
    this.cancelRead(); this.set({ date: date === this.state.agenda?.today ? null : date, agenda: null, error: "", message: "" });
    void this.refresh();
  };
  refresh = (force = false): Promise<void> => {
    if (!this.state.session?.authenticated || this.pending || this.state.recovery || this.waitSeconds()) return Promise.resolve();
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
      if (failure.status === 403) this.loseAccess(null);
    }).finally(() => { if (generation === this.generation) { this.agendaTask = null; this.set({ loading: false }); } });
    return this.agendaTask;
  };
  save = (action: StaffAction, data: StaffCreate | StaffEdit | { expected_revision: number; reason?: string; duration_minutes?: number }, target?: StaffReservation, configuration?: PublicConfiguration): Promise<boolean> => {
    if (this.writeTask) return this.writeTask;
    if (this.pending || !this.state.session?.authenticated || this.waitSeconds()) return Promise.resolve(false);
    if ((action === "create" || action === "edit") && !configuration) { this.set({ error: "Actualiza las condiciones del formulario antes de guardar." }); return Promise.resolve(false); }
    if (action !== "create" && !target) return Promise.resolve(false);
    this.cancelRead();
    this.pending = { action, path: action === "create" ? "" : `${target!.id}/${action}/`, body: JSON.stringify(data), key: this.makeKey(), csrf: this.state.session.csrf_token, actorId: this.state.session.user!.id, original: target ? JSON.stringify(target) : null, conditions: configuration ? captureConfirmationConditions(configuration) : null, uncertain: false, hardBlocked: false };
    return this.sendPending();
  };
  retry = () => this.writeTask ?? (this.pending && this.state.submission !== "blocked" && !this.state.recovery && !this.waitSeconds() ? this.sendPending() : Promise.resolve(false));
  private validateReceipt(result: StaffReceipt, intent: Intent) {
    const sent = JSON.parse(intent.body) as Partial<StaffCreate & StaffEdit>;
    const original = intent.original ? JSON.parse(intent.original) as StaffReservation : null;
    const invalid = () => { throw new ReservationAPIError("protocol"); };
    const status = { create: "confirmed", edit: "confirmed", arrive: "arrived", complete: "completed", cancel: "cancelled", "no-show": "no_show", "correct-no-show": "no_show" }[intent.action];
    if (result.status !== status || result.revision !== (sent.expected_revision ? sent.expected_revision + 1 : 1) || (original && result.id !== original.id)) invalid();
    if (original && (result.confirmation_code !== original.confirmation_code || result.origin !== original.origin || result.customer_reference !== original.customer_reference || result.customer_registered !== original.customer_registered || result.created_by_id !== original.created_by_id)) invalid();
    if (intent.action === "create" || intent.action === "edit") {
      const verified = confirmedReservation({ ...result, status: "confirmed", table_ids: result.tables.map(t => t.id) }, sent as CreateReservationDTO, intent.conditions!);
      if (result.tables.some((t, i) => t.id !== verified.tables[i].id || t.number !== verified.tables[i].number || t.zone !== verified.tables[i].zone)) invalid();
      if (result.name !== sent.name || result.phone !== sent.phone || result.notes !== sent.notes || result.preference.kind !== sent.preference?.kind || result.preference.table_id !== (sent.preference?.kind === "specific" ? sent.preference.table_id : null)) invalid();
      if (intent.action === "create" && (result.origin !== sent.origin || result.created_by_id !== intent.actorId || result.customer_registered || result.customer_reference !== null)) invalid();
    } else {
      const before = original!;
      for (const field of ["name", "phone", "notes", "guest_count", "local_date", "local_time", "time_zone", "duration_minutes", "start_utc_offset_seconds", "end_utc_offset_seconds", "configuration_id", "zone"] as const) if (result[field] !== before[field]) invalid();
      if (instantMicroseconds(result.starts_at) !== instantMicroseconds(before.starts_at) || instantMicroseconds(result.ends_at) !== instantMicroseconds(before.ends_at) || result.preference.kind !== before.preference.kind || result.preference.table_id !== before.preference.table_id) invalid();
      if (result.tables.length !== before.tables.length || result.tables.some((t, i) => t.id !== before.tables[i].id || t.number !== before.tables[i].number || t.zone !== before.tables[i].zone)) invalid();
    }
  }
  private sendPending(): Promise<boolean> {
    const intent = this.pending!;
    if (!this.state.session?.authenticated || this.state.session.user?.id !== intent.actorId || this.state.recovery) { this.loseAccess(null); return Promise.resolve(false); }
    this.set({ submission: "submitting", error: "", message: "", loading: false });
    this.writeTask = this.api.operate(intent.path, intent.body, intent.key, intent.csrf).then(async result => {
      this.validateReceipt(result, intent);
      this.pending = null;
      const messages = { create: "Reserva registrada", edit: "Reserva modificada", arrive: "Llegada registrada", complete: "Visita finalizada", "no-show": "Ausencia registrada", cancel: "Reserva cancelada", "correct-no-show": "Ausencia corregida" };
      this.set({ message: `${messages[intent.action]}.`, ...(intent.action === "create" || intent.action === "edit" ? { date: result.local_date === this.state.agenda?.today ? null : result.local_date } : {}) });
      await this.refresh(true); this.set({ submission: "idle" });
      return true;
    }).catch(async error => {
      const failure = asError(error); this.failure(failure);
      if (failure.status === 403) { intent.uncertain = true; this.loseAccess(null); return false; }
      const definitive = failure.kind === "http" && [400, 404, 409, 429].includes(failure.status);
      if (intent.uncertain || !definitive || failure.code === "IDEMPOTENCY_KEY_REUSED") {
        intent.uncertain = true; intent.hardBlocked = failure.code === "IDEMPOTENCY_KEY_REUSED";
        this.set({ submission: intent.hardBlocked ? "blocked" : "uncertain", error: intent.hardBlocked ? "El encargado debe comprobar esta operación antes de registrarla de nuevo." : "La operación puede haberse guardado. Repite la misma operación para comprobarlo. No cierres ni recargues esta página." });
      } else {
        this.pending = null;
        if (failure.status !== 429) { const message = this.state.error; await this.refresh(true); if (this.state.session?.authenticated) this.set({ error: message }); }
        this.set({ submission: "idle" });
      }
      return false;
    }).finally(() => { this.writeTask = null; });
    return this.writeTask;
  }
}
export const staffFlow = new StaffFlow();
export const managerFlow = new StaffFlow(new StaffAPI(undefined, "manager"));
