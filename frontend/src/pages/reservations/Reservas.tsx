/** Asistente público de cinco pasos: presenta exclusivamente decisiones de la API. */
import { useEffect, useRef } from "react";
import type { FormEvent } from "react";
import ReservationContactStep from "../../components/reservations/ReservationContactStep";
import ReservationDateStep from "../../components/reservations/ReservationDateStep";
import ReservationPeopleStep from "../../components/reservations/ReservationPeopleStep";
import ReservationTableStep from "../../components/reservations/ReservationTableStep";
import ReservationTimeStep from "../../components/reservations/ReservationTimeStep";
import StepProgress from "../../components/reservations/StepProgress";
import { useReservations } from "../../hooks/useReservations.ts";
import { useAvailability } from "../../hooks/useAvailability.ts";
import { addCalendarDays, isCivilDate } from "../../utils/publicReservationDate.ts";
import { formatConfirmedCivilDate, resolveAssignedTables } from "../../utils/confirmedReservation.ts";
import { reservationErrorMessage } from "../../utils/reservationErrors.ts";
import type { ReservationDraft, TablePreference } from "../../types/reservation.type.ts";
import type { ReservationStep } from "./reservationWizard.ts";
import styles from "./Reservas.module.css";
import { useAccount } from "../../hooks/useAccount.ts";

const STEP_TITLES = { 1: "¿Cuántas personas sois?", 2: "¿Qué día quieres venir?", 3: "¿A qué hora?", 4: "¿Dónde quieres sentarte?", 5: "¿A nombre de quién?" };

export default function Reservas() {
  const { state: shared, flow, wait } = useReservations();
  const { state: account } = useAccount();
  useAvailability(flow, shared);
  const state = shared.wizard, draft = state.draft;
  const configuration = shared.configuration;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const transitionLock = useRef(false);
  const pending = flow.hasPending();
  const interactionsDisabled = state.phase !== "ready" || state.isSubmitting || pending;
  const today = flow.today();
  const availability = shared.availability;
  const current = availability.key === flow.queryKey() && availability.status === "ready";
  const tables = current ? availability.tables : null;
  const assignment = tables?.requestedAssignment;

  useEffect(() => {
    const user = account.session?.user;
    if (state.step !== 5 || !user || flow.hasPending()) return;
    const draft = flow.getSnapshot().wizard.draft;
    if (!draft.name) flow.dispatch({ type: "update-contact", field: "name", value: user.full_name });
    if (!draft.phone) flow.dispatch({ type: "update-contact", field: "phone", value: user.mobile });
  }, [flow, state.step, account.session?.user]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Reserva tu mesa | Restaurante Alfonso";
    return () => { document.title = previousTitle; };
  }, []);
  useEffect(() => {
    if (state.phase === "ready") { transitionLock.current = false; return; }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (state.phase === "entering") headingRef.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => flow.dispatch({ type: state.phase === "exiting" ? "show-next-step" : "finish-transition" }), reduced ? 0 : state.phase === "exiting" ? 150 : 250);
    return () => window.clearTimeout(timer);
  }, [flow, state.phase, state.step]);
  useEffect(() => {
    if (shared.confirmation) {
      headingRef.current?.focus({ preventScroll: true });
      headingRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
    }
  }, [shared.confirmation]);
  useEffect(() => {
    // Una reconciliación remota puede desmontar el control que tenía foco.
    // En contacto se conserva el foco del primer campo inválido del formulario.
    if (state.errors.reservation && state.step !== 5) headingRef.current?.focus({ preventScroll: true });
  }, [state.errors.reservation, state.step]);

  function beginTransition(targetStep: ReservationStep, nextDraft: ReservationDraft = draft) {
    if (transitionLock.current || interactionsDisabled) return;
    transitionLock.current = true;
    flow.dispatch({ type: "begin-transition", targetStep, draft: nextDraft });
  }
  function updateSelection(nextDraft: ReservationDraft) { beginTransition(Math.min(state.step + 1, 5) as ReservationStep, nextDraft); }
  function selectDate(date: string) {
    if (!isCivilDate(date) || !today || date < today) return;
    updateSelection({ ...draft, date, ...(date !== draft.date ? { time: null, tablePreference: null } : {}) });
  }
  function selectTime(time: string) {
    if (!current || !availability.slots?.slots.some(s => s.time === time && s.status === "available")) return;
    updateSelection({ ...draft, time, ...(time !== draft.time ? { tablePreference: null } : {}) });
  }
  async function selectTable(preference: TablePreference) {
    if (interactionsDisabled || availability.status === "loading") return;
    if (await flow.choosePreference(preference)) beginTransition(5, flow.getSnapshot().wizard.draft);
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void flow.submit(); }
  function review() {
    if (shared.submission === "rejected") { void flow.loadConfiguration(true).then(() => flow.ensureAvailability(true)); }
    else { void flow.ensureAvailability(true); }
  }
  const summaryTables = assignment && configuration ? resolveAssignedTables(assignment.tableIds, configuration.tables, assignment.zone) : null;
  const tableSummary = summaryTables?.length ? `${draft.tablePreference?.kind === "specific" ? "Mesa elegida" : "Asignación automática"}: ${summaryTables.map(t => `mesa ${t.number}`).join(", ")} (${assignment!.zone === "terraza" ? "Terraza" : "Interior"})` : "Consulta la asignación de mesas";
  const quickAvailable = (day: string | null): boolean | null => {
    if (!day) return false;
    const result = current ? availability.quick.find(q => q.date === day && q.guestCount === draft.guestCount) : undefined;
    return result ? result.slots.some(s => s.status === "available") : null;
  };
  const confirmation = shared.confirmation;

  return (
    <main className={`container ${styles.page}`}>
      <div className={styles.content}>
        <div className={styles.intro}>
          <div className={styles.title}>
            <span className={`${styles.flourish} ${styles.flourishLeft}`} aria-hidden="true" />
            <h1>Reserva tu mesa</h1>
            <span className={styles.flourish} aria-hidden="true" />
          </div>
          <StepProgress currentStep={state.step} />
          <p className={styles.notice}>Reserva online sin necesidad de crear una cuenta.</p>
        </div>
        {!configuration || shared.configurationStatus !== "ready" || !today ? (
          <section aria-label="Servicio de reservas" className={styles.stepBody}>
            {shared.configurationStatus === "error" ? <>
              <p role="alert">{shared.configurationError ? reservationErrorMessage(shared.configurationError) : "No se pudo consultar la configuración."}</p>
              <button type="button" className={styles.restartButton} disabled={wait > 0} onClick={() => { void flow.loadConfiguration(true); }}>{wait ? `Reintentar en ${wait} s` : "Reintentar reservas"}</button>
            </> : <p role="status">Cargando la configuración del restaurante…</p>}
          </section>
        ) : (
          <section className={styles.stepPanel} aria-labelledby="reservation-step-title" aria-busy={state.phase !== "ready" || state.isSubmitting || availability.status === "loading"}>
            <div className={styles.stepBody} data-phase={state.phase}>
              <div className={styles.stepHeader}>
                <h2 id="reservation-step-title" ref={headingRef} tabIndex={-1}>{confirmation ? "Reserva confirmada" : STEP_TITLES[state.step]}</h2>
                {state.step > 1 && !confirmation && <button className={styles.backButton} type="button" disabled={interactionsDisabled} onClick={() => beginTransition((state.step - 1) as ReservationStep)}><span aria-hidden="true">←</span>Volver</button>}
              </div>
              {confirmation ? (
                <div className={styles.confirmation}>
                  <p>Tu reserva está confirmada.</p>
                  <p>Código de confirmación: <strong>{confirmation.confirmationCode}</strong></p>
                  <p>{confirmation.guestCount} comensales · {formatConfirmedCivilDate(confirmation.localDate, confirmation.localTime)}</p>
                  <p>Hasta {formatConfirmedCivilDate(confirmation.endLocalDate, confirmation.endLocalTime)} · {confirmation.durationMinutes} minutos</p>
                  <p>{confirmation.tables.map(t => `Mesa ${t.number}`).join(", ")} · {confirmation.zone === "terraza" ? "Terraza" : "Interior"}</p>
                  <button className={styles.restartButton} type="button" onClick={() => { flow.restart(); window.setTimeout(() => headingRef.current?.focus({ preventScroll: true }), 0); }}>Hacer otra reserva</button>
                </div>
              ) : <>
                {pending && !state.isSubmitting && <div className={styles.confirmation} role="alert">
                  <p>{state.errors.reservation}</p>
                  {shared.submission !== "blocked" && <button className={styles.restartButton} type="button" disabled={wait > 0} onClick={() => { void flow.submit(); }}>{wait ? `Reintentar en ${wait} s` : "Repetir la misma solicitud"}</button>}
                  <a href="tel:+34922860249">Contactar con el restaurante</a>
                </div>}
                {state.isSubmitting && <p role="status">Confirmando tu reserva…</p>}
                {!pending && wait > 0 && <p role="status">Puedes volver a consultar dentro de {wait} s.</p>}
                {!pending && state.step !== 5 && state.errors.reservation && <p role="status">{state.errors.reservation}</p>}
                {!pending && availability.status === "loading" && <p role="status">Consultando disponibilidad…</p>}
                {!pending && availability.status === "error" && <div role="alert">
                  <p>{reservationErrorMessage(availability.error!)}</p>
                  <button className={styles.restartButton} type="button" disabled={wait > 0} onClick={() => { void flow.ensureAvailability(true); }}>{wait ? `Reintentar en ${wait} s` : "Reintentar disponibilidad"}</button>
                </div>}
                {state.step === 1 && <ReservationPeopleStep selectedCount={draft.guestCount} minGuests={configuration.minGuests} maxGuests={configuration.maxGuests} disabled={interactionsDisabled} onSelect={guestCount => updateSelection({ ...draft, guestCount })} />}
                {state.step === 2 && <ReservationDateStep today={today} tomorrow={addCalendarDays(today, 1)} timeZone={configuration.timeZone} selectedDate={draft.date} todayAvailable={quickAvailable(today)} tomorrowAvailable={quickAvailable(addCalendarDays(today, 1))} disabled={interactionsDisabled} onSelect={selectDate} />}
                {state.step === 3 && current && <ReservationTimeStep slots={availability.slots?.slots ?? []} selectedTime={draft.time} disabled={interactionsDisabled} onSelect={selectTime} onChangeDate={() => beginTransition(2)} />}
                {state.step === 4 && current && <ReservationTableStep tables={tables?.tables ?? []} preference={draft.tablePreference} automaticAvailable={Boolean(tables?.automaticAssignment)} disabled={interactionsDisabled} onSelect={preference => { void selectTable(preference); }} onChangeTime={() => beginTransition(3)} />}
                {state.step === 5 && <ReservationContactStep draft={draft} timeZone={configuration.timeZone} errors={pending ? {} : state.errors} disabled={interactionsDisabled} isSubmitting={state.isSubmitting} canSubmit={flow.canConfirm() && !pending} reviewDisabled={wait > 0} reviewLabel={wait ? `Reintentar en ${wait} s` : shared.submission === "rejected" ? "Actualizar sesión y disponibilidad" : "Revisar disponibilidad"} tableSummary={tableSummary} onChange={(field, value) => flow.dispatch({ type: "update-contact", field, value })} onSubmit={submit} onReviewAvailability={review} />}
                <p className={styles.confirmationNote}>Duración prevista: {configuration.durationMinutes} minutos. Zona horaria: {configuration.timeZone}.</p>
              </>}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
