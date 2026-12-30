/** Estado compartido en memoria: sesiones, consultas coherentes e intentos idempotentes. */
import { INITIAL_RESERVATION_STATE, reservationWizardReducer } from "../pages/reservations/reservationWizard.ts";
import type { ReservationWizardAction, ReservationWizardState } from "../pages/reservations/reservationWizard.ts";
import type { ConfirmationConditions, ConfirmedReservation, CreateReservationDTO, PublicConfiguration, SlotsAvailability, Snapshot, TablesAvailability } from "../types/reservation-api.type.ts";
import type { TablePreference } from "../types/reservation.type.ts";
import { addCalendarDays, serverDateKey } from "../utils/publicReservationDate.ts";
import { serverFormErrors, validateContact, reservationErrorMessage } from "../utils/reservationErrors.ts";
import { ReservationAPIError } from "./api.ts";
import { ReservationAPI } from "./reservation-api.ts";
import { captureConfirmationConditions, confirmedReservation } from "../utils/confirmedReservation.ts";

type AvailabilityState = { status: "idle" | "loading" | "ready" | "error"; key: string; slots: SlotsAvailability | null; tables: TablesAvailability | null; quick: SlotsAvailability[]; error: ReservationAPIError | null };
export type ReservationFlowState = {
  configuration: PublicConfiguration | null; configurationStatus: "idle" | "loading" | "ready" | "error"; configurationError: ReservationAPIError | null;
  wizard: ReservationWizardState; availability: AvailabilityState; confirmation: ConfirmedReservation | null;
  submission: "idle" | "submitting" | "rejected" | "uncertain" | "blocked" | "confirmed"; retryUntil: number; serverTime: string | null;
};
type Intent = { body: string; key: string; csrf: string; conditions: ConfirmationConditions; uncertain: boolean };
const emptyAvailability = (): AvailabilityState => ({ status: "idle", key: "", slots: null, tables: null, quick: [], error: null });
const apiError = (error: unknown) => error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol");

export class ReservationFlow {
  api: ReservationAPI;
  private clock: () => number;
  private makeKey: () => string;
  private listeners = new Set<() => void>();
  private state: ReservationFlowState = { configuration: null, configurationStatus: "idle", configurationError: null, wizard: INITIAL_RESERVATION_STATE, availability: emptyAvailability(), confirmation: null, submission: "idle", retryUntil: 0, serverTime: null };
  private configurationTask: Promise<PublicConfiguration | null> | null = null;
  private queryTask: Promise<TablesAvailability | null> | null = null;
  private queryController: AbortController | null = null;
  private queryGeneration = 0;
  private queryAt = 0;
  private highRevision = 0;
  private pending: Intent | null = null;
  private submissionTask: Promise<void> | null = null;
  private contactCustomerId: number | null | undefined;
  private editedContactFields = new Set<"name" | "phone">();
  constructor(api = new ReservationAPI(), clock = () => performance.now(), makeKey: () => string = () => crypto.randomUUID()) { this.api = api; this.clock = clock; this.makeKey = makeKey; }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(patch: Partial<ReservationFlowState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  waitSeconds = () => Math.max(0, Math.ceil((this.state.retryUntil - this.clock()) / 1000));
  hasPending = () => this.pending !== null;
  private cooldown(error: ReservationAPIError) { if (error.retryAfter) this.set({ retryUntil: Math.max(this.state.retryUntil, this.clock() + error.retryAfter * 1000) }); }
  private cancelQueries() { this.queryGeneration++; this.queryController?.abort(); this.queryController = null; this.queryTask = null; }
  dispatch = (action: ReservationWizardAction) => {
    if (this.pending && !["show-next-step", "finish-transition"].includes(action.type)) return;
    if (action.type === "update-contact" && action.field !== "observations") this.editedContactFields.add(action.field);
    if (action.type === "reset") this.editedContactFields.clear();
    const previous = this.state.wizard;
    const wizard = reservationWizardReducer(previous, action);
    const changed = this.selection(wizard) !== this.selection(previous);
    if (changed) this.cancelQueries();
    this.set({ wizard, ...(changed ? { availability: emptyAvailability() } : {}) });
  };
  syncCustomerContact = (customer: { id: number; full_name: string; mobile: string } | null) => {
    // Ni el borrador ni la identidad del contacto cambian mientras se recupera un intento.
    if (this.pending) return;
    const nextId = customer?.id ?? null;
    const changed = this.contactCustomerId !== undefined && this.contactCustomerId !== nextId;
    if (changed && this.state.confirmation) this.restart();
    let draft = this.state.wizard.draft;
    if (changed) {
      draft = { ...draft, name: "", phone: "", ...(this.contactCustomerId !== null ? { observations: "" } : {}) };
      this.editedContactFields.clear();
    }
    this.contactCustomerId = nextId;
    if (customer && this.state.wizard.step === 5) {
      draft = { ...draft,
        name: this.editedContactFields.has("name") ? draft.name : customer.full_name,
        phone: this.editedContactFields.has("phone") ? draft.phone : customer.mobile };
    }
    const current = this.state.wizard.draft;
    if (draft.name !== current.name || draft.phone !== current.phone || draft.observations !== current.observations)
      this.dispatch({ type: "reconcile", draft });
  };
  private selection(wizard = this.state.wizard) { const d = wizard.draft; return JSON.stringify([Math.min(wizard.step, 4), d.guestCount, d.date, d.time, d.tablePreference]); }
  queryKey = () => `${this.state.configuration?.configurationId ?? ""}:${this.selection()}:${this.today()}`;
  today = () => this.state.configuration && this.state.serverTime ? serverDateKey(this.state.serverTime, this.state.configuration.timeZone) : null;
  private reference(metadata: Snapshot) { if (!this.state.serverTime || Date.parse(metadata.calculatedAt) >= Date.parse(this.state.serverTime)) this.set({ serverTime: metadata.calculatedAt }); }

  loadConfiguration = (force = false): Promise<PublicConfiguration | null> => {
    // Durante un resultado incierto un bootstrap podría crear otra sesión y otro ámbito.
    if (this.pending || this.waitSeconds()) return Promise.resolve(this.state.configuration);
    if (this.configurationTask) return this.configurationTask;
    if (!force && this.state.configuration) return Promise.resolve(this.state.configuration);
    this.cancelQueries();
    this.set({ configurationStatus: "loading", configurationError: null, availability: emptyAvailability() });
    this.configurationTask = this.api.configuration().then(configuration => {
      if (configuration.availabilityRevision < this.highRevision) throw new ReservationAPIError("http", 409, "STALE_RESPONSE");
      this.highRevision = configuration.availabilityRevision;
      let wizard = this.state.wizard;
      const count = wizard.draft.guestCount;
      if (count !== null && (count < configuration.minGuests || count > configuration.maxGuests)) wizard = reservationWizardReducer(wizard, { type: "reconcile", step: 1, draft: { ...wizard.draft, guestCount: null, time: null, tablePreference: null } });
      const changed = this.state.configuration && this.state.configuration.configurationId !== configuration.configurationId;
      if (changed) wizard = { ...wizard, errors: { ...wizard.errors, reservation: reservationErrorMessage(new ReservationAPIError("http", 409, "CONFIGURATION_CHANGED")) } };
      this.set({ configuration, configurationStatus: "ready", wizard }); this.reference(configuration);
      return configuration;
    }).catch(error => { const failure = apiError(error); this.cooldown(failure); this.set({ configurationStatus: "error", configurationError: failure }); return null; }).finally(() => { this.configurationTask = null; });
    return this.configurationTask;
  };

  ensureAvailability = (force = false, attempt = 0): Promise<TablesAvailability | null> => {
    const config = this.state.configuration;
    const { wizard } = this.state;
    const d = wizard.draft;
    if (!config || this.state.configurationStatus !== "ready" || this.pending || this.waitSeconds() || wizard.confirmationCode || wizard.phase !== "ready" || wizard.step < 2 || !d.guestCount) return Promise.resolve(null);
    const key = this.queryKey();
    if (this.queryTask && this.state.availability.key === key) return this.queryTask;
    if (!force && this.state.availability.key === key && this.state.availability.status === "ready" && this.clock() - this.queryAt < 30_000) return Promise.resolve(this.state.availability.tables);
    this.cancelQueries();
    const generation = this.queryGeneration;
    const controller = new AbortController(); this.queryController = controller;
    const preference: TablePreference = d.tablePreference ?? { kind: "automatic" };
    const today = this.today()!;
    this.set({ availability: { ...emptyAvailability(), status: "loading", key } });
    const run = async () => {
      const quick: SlotsAvailability[] = [];
      let slots: SlotsAvailability | null = null;
      let tables: TablesAvailability | null = null;
      if (wizard.step === 2) {
        const tomorrow = addCalendarDays(today, 1);
        quick.push(...await Promise.all([today, ...(tomorrow ? [tomorrow] : [])].map(day => this.api.slots(day, d.guestCount!, controller.signal))));
      } else if (d.date) {
        [slots, tables] = await Promise.all([
          this.api.slots(d.date, d.guestCount!, controller.signal),
          d.time && wizard.step >= 4 ? this.api.tables(d.date, d.time, d.guestCount!, preference, controller.signal) : Promise.resolve(null),
        ]);
      }
      if (generation !== this.queryGeneration) return null;
      const results: Snapshot[] = [...quick, ...(slots ? [slots] : []), ...(tables ? [tables] : [])];
      if (results.some(r => r.configurationId !== config.configurationId)) throw new ReservationAPIError("http", 409, "CONFIGURATION_CHANGED");
      if (results.some(r => r.availabilityRevision < this.highRevision || r.availabilityRevision !== results[0].availabilityRevision)) throw new ReservationAPIError("http", 409, "STALE_RESPONSE");
      if (tables && (tables.tables.length !== config.tables.length || tables.tables.some(t => !config.tables.some(c => c.id === t.id && c.zone === t.zone)))) throw new ReservationAPIError("protocol");
      if (results.length) { this.highRevision = results[0].availabilityRevision; results.forEach(r => this.reference(r)); }
      this.queryAt = this.clock();
      this.set({ availability: { status: "ready", key, slots, tables, quick, error: null } });
      if (d.time && slots && !slots.slots.some(s => s.time === d.time && s.status === "available")) {
        this.dispatch({ type: "reconcile", step: 3, draft: { ...this.state.wizard.draft, time: null, tablePreference: null }, errors: { reservation: "Esa hora ha dejado de estar disponible. Elige otra hora." } });
      } else if (d.tablePreference && tables && !tables.requestedAssignment) {
        this.dispatch({ type: "reconcile", step: 4, draft: { ...this.state.wizard.draft, tablePreference: null }, errors: { reservation: reservationErrorMessage(new ReservationAPIError("http", 409, tables.assignmentReason ?? "NO_VALID_COMBINATION")) } });
      }
      return tables;
    };
    this.queryTask = run().catch(async error => {
      if (generation !== this.queryGeneration) return null;
      const failure = apiError(error);
      if (attempt === 0 && ["CONFIGURATION_CHANGED", "STALE_RESPONSE"].includes(failure.code)) {
        if (failure.code === "CONFIGURATION_CHANGED") await this.loadConfiguration(true);
        else this.cancelQueries();
        return this.ensureAvailability(true, 1);
      }
      if (attempt === 0 && failure.status === 400 && ["INVALID_TIME", "RESERVATION_INTERVAL_OUT_OF_RANGE", "INVALID_GUEST_COUNT"].includes(failure.code)) {
        if (failure.code !== "INVALID_GUEST_COUNT") this.dispatch({ type: "reconcile", step: 3, draft: { ...this.state.wizard.draft, time: null, tablePreference: null }, errors: { reservation: reservationErrorMessage(failure) } });
        await this.loadConfiguration(true);
        return this.ensureAvailability(true, 1);
      }
      this.cooldown(failure);
      this.set({ availability: { ...emptyAvailability(), status: "error", key, error: failure } }); return null;
    }).finally(() => { if (generation === this.queryGeneration) { this.queryTask = null; this.queryController = null; } });
    return this.queryTask;
  };

  canConfirm = () => {
    const a = this.state.availability;
    return this.state.configurationStatus === "ready" && a.status === "ready" && a.key === this.queryKey() && Boolean(this.state.wizard.draft.tablePreference && a.tables?.requestedAssignment) && !this.waitSeconds();
  };
  choosePreference = async (preference: TablePreference) => {
    if (this.pending) return false;
    this.dispatch({ type: "reconcile", draft: { ...this.state.wizard.draft, tablePreference: preference } });
    const result = await this.ensureAvailability();
    return Boolean(result?.requestedAssignment && this.canConfirm() && JSON.stringify(this.state.wizard.draft.tablePreference) === JSON.stringify(preference));
  };
  submit = (): Promise<void> => {
    if (this.submissionTask) return this.submissionTask;
    if (this.state.submission === "blocked" || this.state.confirmation || this.waitSeconds()) return Promise.resolve();
    if (!this.pending) {
      const errors = validateContact(this.state.wizard.draft);
      if (Object.keys(errors).length) { this.dispatch({ type: "set-errors", errors }); return Promise.resolve(); }
      if (!this.canConfirm()) { this.dispatch({ type: "set-errors", errors: { reservation: "Consulta la disponibilidad antes de confirmar." } }); return Promise.resolve(); }
      const d = this.state.wizard.draft, p = d.tablePreference!;
      const dto: CreateReservationDTO = { date: d.date!, time: d.time!, guest_count: d.guestCount!, preference: p.kind === "automatic" ? { kind: "automatic" } : { kind: "specific", table_id: p.tableId }, name: d.name, phone: d.phone, notes: d.observations, expected_configuration_id: this.state.availability.tables!.configurationId };
      this.pending = { body: JSON.stringify(dto), key: this.makeKey(), csrf: this.api.csrf, conditions: captureConfirmationConditions(this.state.configuration!), uncertain: false };
    }
    const intent = this.pending;
    this.cancelQueries();
    this.set({ submission: "submitting", wizard: reservationWizardReducer(this.state.wizard, { type: "begin-submit" }) });
    this.submissionTask = this.api.confirm(intent.body, intent.key, intent.csrf).then(dto => {
      const sent: CreateReservationDTO = JSON.parse(intent.body);
      let confirmation: ConfirmedReservation;
      try { confirmation = confirmedReservation(dto, sent, intent.conditions); }
      catch { throw new ReservationAPIError("protocol", 201); }
      this.pending = null;
      this.set({ confirmation, submission: "confirmed", wizard: reservationWizardReducer(this.state.wizard, { type: "submit-success", confirmationCode: dto.confirmation_code }) });
    }).catch(async error => {
      const failure = apiError(error); this.cooldown(failure);
      const definitive = failure.kind === "http" && [400, 403, 409, 429].includes(failure.status);
      if (intent.uncertain || !definitive || failure.code === "IDEMPOTENCY_KEY_REUSED") {
        intent.uncertain = true;
        const blocked = failure.status === 403 || failure.code === "IDEMPOTENCY_KEY_REUSED";
        this.set({ submission: blocked ? "blocked" : "uncertain", wizard: reservationWizardReducer(this.state.wizard, { type: "submit-failure", errors: { reservation: blocked ? "No podemos recuperar este intento con seguridad. Contacta con el restaurante antes de hacer otra reserva." : "No sabemos todavía si tu reserva quedó confirmada. Repite la misma solicitud para comprobarlo. No cierres ni recargues esta página." } }) });
      } else {
        this.pending = null;
        this.set({ submission: "rejected", availability: emptyAvailability(), wizard: reservationWizardReducer(this.state.wizard, { type: "submit-failure", errors: serverFormErrors(failure) }) });
        if (failure.code === "CONFIGURATION_CHANGED") await this.loadConfiguration(true);
        else if (![403, 429].includes(failure.status)) await this.ensureAvailability(true);
      }
    }).finally(() => { this.submissionTask = null; });
    return this.submissionTask;
  };
  restart = () => {
    if (this.pending) return;
    this.editedContactFields.clear();
    this.cancelQueries(); this.set({ wizard: INITIAL_RESERVATION_STATE, availability: emptyAvailability(), confirmation: null, submission: "idle" });
  };
}
/** Sobrevive a cambios de ruta y al montaje de comprobación de StrictMode. No usa almacenamiento persistente. */
export const reservationFlow = new ReservationFlow();
