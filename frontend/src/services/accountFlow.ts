/** Estado privado en memoria. Una operación incierta conserva identidad, cuerpo y clave. */
import { AccountAPI } from "./account-api.ts";
import type { AccountSession, CustomerPage, CustomerReservation } from "./account-api.ts";
import { ReservationAPIError } from "./api.ts";
import { reservationFlow } from "./reservationFlow.ts";
import { reservationErrorMessage } from "../utils/reservationErrors.ts";
import { captureConfirmationConditions, confirmedReservation } from "../utils/confirmedReservation.ts";
import type { ConfirmationConditions, CreateReservationDTO, PublicConfiguration } from "../types/reservation-api.type.ts";
type Intent = { id: string; action: "edit" | "cancel"; actor: number; body: string; key: string; csrf: string; uncertain: boolean; hardBlocked: boolean; original: string; conditions: ConfirmationConditions | null };
type State = { session: AccountSession | null; status: "idle" | "loading" | "ready" | "error"; busy: boolean; error: string; message: string; reservations: CustomerPage | null; submission: "idle" | "submitting" | "uncertain" | "blocked"; completedOperation: { id: string; action: "edit" | "cancel" } | null };
export function accountError(error: unknown) {
  if (!(error instanceof ReservationAPIError)) return "No se pudo completar la operación. Inténtalo de nuevo.";
  if (error.code === "TOKEN_INVALID") return "El enlace ha caducado o ya se ha utilizado. Solicita uno nuevo.";
  if (error.code === "INVALID_CREDENTIALS") return "Revisa el correo y la contraseña. Comprueba también que has verificado tu correo.";
  if (error.code === "CUSTOMER_EDIT_TOO_LATE") return "Para modificar la reserva debe faltar al menos una hora para el inicio original y el nuevo horario.";
  if (error.code === "CUSTOMER_CANCEL_TOO_LATE") return "La reserva ya ha comenzado. Contacta con el restaurante.";
  const fields = Object.values(error.fields).flatMap(values => Array.isArray(values) ? values.map(v => v.message) : []);
  return fields.length ? fields.join(" ") : reservationErrorMessage(error);
}
export class AccountFlow {
  api: AccountAPI;
  private state: State = { session: null, status: "idle", busy: false, error: "", message: "", reservations: null, submission: "idle", completedOperation: null };
  private listeners = new Set<() => void>();
  private pending: Intent | null = null;
  private task: Promise<void> | null = null;
  private retryUntil = 0;
  constructor(api = new AccountAPI()) { this.api = api; }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<State>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  hasPending = () => this.pending !== null;
  waitSeconds = () => Math.max(0, Math.ceil((this.retryUntil - performance.now()) / 1000));
  private failure(error: unknown) { if (error instanceof ReservationAPIError) this.retryUntil = Math.max(this.retryUntil, performance.now() + error.retryAfter * 1000); this.set({ error: accountError(error) }); }
  private accept(session: AccountSession) {
    const changed = session.user?.id !== this.state.session?.user?.id;
    // Los intentos pendientes conservan su propio token; este es para futuras reservas.
    reservationFlow.api.csrf = session.csrf_token;
    reservationFlow.syncCustomerContact(session.user);
    this.set({ session, status: "ready", ...(changed ? { reservations: null } : {}) });
    if (this.pending) {
      if (session.user?.id === this.pending.actor) { this.pending.csrf = session.csrf_token; this.set({ submission: this.pending.hardBlocked ? "blocked" : "uncertain", error: this.pending.hardBlocked ? "El restaurante debe comprobar esta operación antes de volver a registrarla." : "Acceso comprobado. Repite la misma operación para recuperar su resultado." }); }
      else this.set({ submission: "blocked", reservations: null, error: "Hay una operación incierta de otra cuenta. Accede con la cuenta que la inició antes de continuar." });
    }
  }
  loadSession = (force = false): Promise<void> => {
    if (reservationFlow.hasPending() || this.state.busy || this.waitSeconds()) return Promise.resolve();
    if (this.task) return this.task;
    if (!force && this.state.status === "ready") return Promise.resolve();
    this.set({ status: "loading" });
    this.task = this.api.session().then(s => this.accept(s)).catch(e => { reservationFlow.syncCustomerContact(null); this.failure(e); this.set({ status: "error", session: null, reservations: null }); }).finally(() => { this.task = null; });
    return this.task;
  };
  run = async (action: string, values: object = {}) => {
    // Un perfil leído antes de login/logout no debe llegar después y restaurar otra identidad.
    if (this.task) await this.task;
    if (this.state.busy || reservationFlow.hasPending() || this.waitSeconds() || !this.state.session) return;
    if (this.pending && !["login", "logout"].includes(action)) return;
    const csrf = this.state.session.csrf_token;
    this.set({ busy: true, error: "", message: "" });
    try {
      if (action === "login") this.accept(await this.api.login(values, csrf));
      else if (action === "logout") { reservationFlow.syncCustomerContact(null); this.set({ session: null, reservations: null }); this.accept(await this.api.logout(csrf)); }
      else if (action === "profile") {
        const user = await this.api.profile(values, csrf); reservationFlow.syncCustomerContact(user); this.set({ session: { ...this.state.session!, user }, message: "Datos personales actualizados." });
      } else if (action === "password-change") { this.accept(await this.api.changePassword(values, csrf)); this.set({ message: "Contraseña actualizada." }); }
      else this.set({ message: (await this.api.action(action, values, csrf)).message });
      if (!this.pending && ["login", "logout", "password-change", "password-reset/confirm"].includes(action)) {
        await reservationFlow.loadConfiguration(true);
        this.accept(await this.api.session().catch(error => {
          reservationFlow.syncCustomerContact(null);
          this.set({ status: "error", session: null, reservations: null });
          throw error;
        }));
      }
    } catch (error) { this.failure(error); if (error instanceof ReservationAPIError && error.status === 403 && error.code !== "INVALID_CREDENTIALS") this.set({ session: null, reservations: null, status: "error" }); }
    finally { this.set({ busy: false }); }
  };
  loadReservations = async (view: "upcoming" | "history", page = 1) => {
    if (this.state.busy || this.pending || !this.state.session?.authenticated || this.waitSeconds()) return;
    const actor = this.state.session.user!.id;
    this.set({ busy: true, error: "", reservations: null });
    try { const reservations = await this.api.reservations(view, page); if (actor === this.state.session?.user?.id) this.set({ reservations }); }
    catch (error) { this.failure(error); if (error instanceof ReservationAPIError && error.status === 403) this.set({ session: null, status: "error", reservations: null }); }
    finally { this.set({ busy: false }); }
  };
  save = async (reservation: CustomerReservation, action: "edit" | "cancel", values: object, configuration?: PublicConfiguration) => {
    if (this.pending || this.state.busy || !this.state.session?.user || this.waitSeconds()) return;
    this.pending = { id: reservation.id, action, actor: this.state.session.user.id, body: JSON.stringify(values), key: crypto.randomUUID(), csrf: this.state.session.csrf_token, uncertain: false, hardBlocked: false, original: JSON.stringify(reservation), conditions: configuration ? captureConfirmationConditions(configuration) : null };
    await this.send();
  };
  retry = () => this.state.submission === "uncertain" ? this.send() : Promise.resolve();
  private async send() {
    const intent = this.pending;
    if (!intent || this.state.busy || this.state.session?.user?.id !== intent.actor || this.waitSeconds()) return;
    this.set({ busy: true, submission: "submitting", error: "", message: "" });
    try {
      const result = await this.api.save(intent.id, intent.action, intent.body, intent.key, intent.csrf);
      const sent = JSON.parse(intent.body);
      if (result.id !== intent.id || result.revision !== sent.expected_revision + 1 || result.status !== (intent.action === "cancel" ? "cancelled" : "confirmed")
          || (intent.action === "edit" && (result.name !== sent.name || result.phone !== sent.phone || result.local_date !== sent.date || result.local_time !== sent.time || result.guest_count !== sent.guest_count))) throw new ReservationAPIError("protocol", 201);
      const original: CustomerReservation = JSON.parse(intent.original);
      if (result.confirmation_code !== original.confirmation_code) throw new ReservationAPIError("protocol", 201);
      if (intent.action === "edit" && intent.conditions) confirmedReservation({ ...result, status: "confirmed" }, sent as CreateReservationDTO, intent.conditions);
      if (intent.action === "cancel") {
        for (const field of ["name", "phone", "notes", "guest_count", "starts_at", "ends_at", "local_date", "local_time", "time_zone", "duration_minutes", "configuration_id", "start_utc_offset_seconds", "end_utc_offset_seconds", "zone"] as const)
          if (result[field] !== original[field]) throw new ReservationAPIError("protocol", 201);
        if (JSON.stringify(result.table_ids) !== JSON.stringify(original.table_ids) || JSON.stringify(result.preference) !== JSON.stringify(original.preference)) throw new ReservationAPIError("protocol", 201);
      }
      this.pending = null;
      this.set({ submission: "idle", reservations: null, completedOperation: { id: intent.id, action: intent.action }, message: intent.action === "cancel" ? "Reserva cancelada. Se conserva en tu histórico." : "Reserva actualizada." });
    } catch (error) {
      this.failure(error);
      const definitive = error instanceof ReservationAPIError && error.kind === "http" && [400, 403, 404, 409, 429].includes(error.status);
      if (intent.uncertain || !definitive || (error instanceof ReservationAPIError && error.code === "IDEMPOTENCY_KEY_REUSED")) {
        intent.uncertain = true;
        intent.hardBlocked = error instanceof ReservationAPIError && error.code === "IDEMPOTENCY_KEY_REUSED";
        this.set({ submission: intent.hardBlocked || (error instanceof ReservationAPIError && [403, 404].includes(error.status)) ? "blocked" : "uncertain", error: "La operación puede haberse guardado. Conservamos la solicitud original: comprueba la sesión y repite la misma operación. No cierres ni recargues esta página." });
      } else { this.pending = null; this.set({ submission: "idle" }); }
    } finally { this.set({ busy: false }); }
  }
}
export const accountFlow = new AccountFlow();
