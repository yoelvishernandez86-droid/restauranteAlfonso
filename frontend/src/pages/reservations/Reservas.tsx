/** Implementación propia del frontend cubierta por esta documentación. */

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { FormEvent } from "react";

import ReservationContactStep from "../../components/reservations/ReservationContactStep";
import ReservationDateStep from "../../components/reservations/ReservationDateStep";
import ReservationPeopleStep from "../../components/reservations/ReservationPeopleStep";
import ReservationTableStep from "../../components/reservations/ReservationTableStep";
import ReservationTimeStep from "../../components/reservations/ReservationTimeStep";
import StepProgress from "../../components/reservations/StepProgress";
import {
  createReservationService,
} from "../../services/reservation.service";
import {
  DEFAULT_RESTAURANT_CONFIGURATION,
} from "../../services/reservationConfig";
import type { RestaurantConfiguration } from "../../services/reservationConfig";
import type {
  ReservationDraft,
  ReservationFormErrors,
  TablePreference,
} from "../../types/reservation.type";
import {
  addCalendarDays,
  getCanaryDateKey,
  isDateBeforeToday,
  isValidReservationDateKey,
} from "../../utils/reservationDate";
import {
  INITIAL_RESERVATION_STATE,
  reservationWizardReducer,
} from "./reservationWizard";
import type { ReservationStep } from "./reservationWizard";
import styles from "./Reservas.module.css";

const STEP_TITLES: Record<ReservationStep, string> = {
  1: "¿Cuántas personas sois?",
  2: "¿Qué día quieres venir?",
  3: "¿A qué hora?",
  4: "¿Dónde quieres sentarte?",
  5: "¿A nombre de quién?",
};

const EXIT_DURATION_MS = 150;
const ENTER_DURATION_MS = 250;

/**
 * Ejecuta la lógica de validateContact( en el flujo del frontend.
 */
function validateContact(draft: ReservationDraft): ReservationFormErrors {
  const errors: ReservationFormErrors = {};
  const name = draft.name.trim();
  const normalizedPhone = draft.phone.replace(/[\s().-]/g, "");

  if (name.length < 2 || name.length > 80) {
    errors.name = "Escribe un nombre de entre 2 y 80 caracteres.";
  }

  if (!/^\+[1-9]\d{6,14}$/.test(normalizedPhone)) {
    errors.phone =
      "Escribe el teléfono con prefijo internacional, por ejemplo +34 600 000 000.";
  }

  if (draft.observations.length > 500) {
    errors.observations = "Las observaciones no pueden superar 500 caracteres.";
  }

  return errors;
}

/**
 * Ejecuta la lógica de Reservas en el flujo del frontend.
 */
export default function Reservas({
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
}: {
  configuration?: RestaurantConfiguration;
}) {
  const reservationService = useMemo(
    () => createReservationService(configuration),
    [configuration],
  );
  const [state, dispatch] = useReducer(
    reservationWizardReducer,
    INITIAL_RESERVATION_STATE,
  );
  const [reference, setReference] = useState(() => new Date());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const transitionLock = useRef(false);
  const submissionLock = useRef(false);
  const today = getCanaryDateKey(reference, configuration.reservation.timeZone);
  const tomorrow = addCalendarDays(today, 1);
  const { draft } = state;
  const interactionsDisabled = state.phase !== "ready";

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Reserva tu mesa | Restaurante Alfonso";

    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => setReference(new Date()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (state.phase === "exiting") {
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
        ? 0
        : EXIT_DURATION_MS;
      const timeoutId = window.setTimeout(
        () => dispatch({ type: "show-next-step" }),
        duration,
      );
      return () => window.clearTimeout(timeoutId);
    }

    if (state.phase === "entering") {
      headingRef.current?.focus({ preventScroll: true });
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
        ? 0
        : ENTER_DURATION_MS;
      const timeoutId = window.setTimeout(() => {
        dispatch({ type: "finish-transition" });
        transitionLock.current = false;
      }, duration);
      return () => window.clearTimeout(timeoutId);
    }
  }, [state.phase, state.step]);

  useEffect(() => {
    if (state.confirmationCode) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [state.confirmationCode]);

  const timeSlots = useMemo(
    () =>
      draft.date && draft.guestCount
        ? reservationService.getAvailableTimeSlots(draft.date, draft.guestCount, { reference })
        : [],
    [draft.date, draft.guestCount, reference, reservationService],
  );

  const dateOptionsAvailability = useMemo(() => {
    const guestCount = draft.guestCount;
    if (guestCount === null) return { today: false, tomorrow: false };

    const hasAvailability = (date: string) =>
      reservationService.getAvailableTimeSlots(date, guestCount, { reference }).some(
        ({ status }) => status === "available",
      );

    return {
      today: hasAvailability(today),
      tomorrow: hasAvailability(tomorrow),
    };
  }, [draft.guestCount, reference, reservationService, today, tomorrow]);

  const availability = useMemo(
    () =>
      draft.date && draft.time && draft.guestCount
        ? reservationService.getReservationAvailability(
            draft.date,
            draft.time,
            draft.guestCount,
            draft.tablePreference ?? { kind: "automatic" },
            { reference },
          )
        : null,
    [
      draft.date,
      draft.time,
      draft.guestCount,
      draft.tablePreference,
      reference,
      reservationService,
    ],
  );

  const availableTables = availability?.tables ?? [];
  const assignment = availability?.requestedAssignment ?? null;
  const automaticAssignment = availability?.automaticAssignment ?? null;

  /**
   * Ejecuta la lógica de beginTransition( en el flujo del frontend.
   */
  function beginTransition(
    targetStep: ReservationStep,
    nextDraft: ReservationDraft = draft,
  ) {
    if (transitionLock.current || state.phase !== "ready") return;
    transitionLock.current = true;
    dispatch({ type: "begin-transition", targetStep, draft: nextDraft });
  }

  /**
   * Ejecuta la lógica de updateSelection( en el flujo del frontend.
   */
  function updateSelection(nextDraft: ReservationDraft) {
    const reconciledDraft = reservationService.reconcileReservationDraft(
      nextDraft,
      reference,
    );
    const nextStep = Math.min(state.step + 1, 5) as ReservationStep;
    beginTransition(nextStep, reconciledDraft);
  }

  /**
   * Ejecuta la lógica de handleSelectDate( en el flujo del frontend.
   */
  function handleSelectDate(date: string) {
    if (
      !isValidReservationDateKey(date) ||
      isDateBeforeToday(date, today)
    ) return;
    updateSelection({ ...draft, date });
  }

  /**
   * Ejecuta la lógica de handleSelectTime( en el flujo del frontend.
   */
  function handleSelectTime(time: string) {
    if (
      !timeSlots.some(
        (slot) => slot.time === time && slot.status !== "unavailable",
      )
    ) {
      return;
    }

    updateSelection({ ...draft, time });
  }

  /**
   * Ejecuta la lógica de handleSelectTable( en el flujo del frontend.
   */
  function handleSelectTable(preference: TablePreference) {
    if (!draft.date || !draft.time || !draft.guestCount) return;
    if (
      !reservationService.getTableAssignment(
        draft.date,
        draft.time,
        draft.guestCount,
        preference,
        { reference },
      )
    ) {
      return;
    }

    updateSelection({ ...draft, tablePreference: preference });
  }

  /**
   * Ejecuta la lógica de handleBack( en el flujo del frontend.
   */
  function handleBack() {
    if (state.step === 1) return;
    beginTransition((state.step - 1) as ReservationStep);
  }

  /**
   * Ejecuta la lógica de async function handleSubmit( en el flujo del frontend.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.isSubmitting || submissionLock.current) return;
    submissionLock.current = true;

    const errors = validateContact(draft);
    if (Object.keys(errors).length > 0) {
      dispatch({ type: "set-errors", errors });
      submissionLock.current = false;
      return;
    }

    if (
      !draft.date ||
      !draft.time ||
      !draft.guestCount ||
      !draft.tablePreference ||
      !reservationService.getTableAssignment(
        draft.date,
        draft.time,
        draft.guestCount,
        draft.tablePreference,
        { reference },
      )
    ) {
      dispatch({
        type: "set-errors",
        errors: {
          reservation:
            "La disponibilidad ha cambiado. Comprueba de nuevo la hora y la mesa.",
        },
      });
      submissionLock.current = false;
      return;
    }

    dispatch({ type: "begin-submit" });

    try {
      const result = await reservationService.submitMockReservation(draft, new Date());
      dispatch({
        type: "submit-success",
        confirmationCode: result.confirmationCode,
      });
    } catch (error) {
      submissionLock.current = false;
      dispatch({
        type: "submit-failure",
        errors: {
          reservation:
            error instanceof Error
              ? error.message
              : "No se pudo completar la simulación de la reserva.",
        },
      });
    }
  }

  /**
   * Ejecuta la lógica de handleReviewAvailability( en el flujo del frontend.
   */
  function handleReviewAvailability() {
    beginTransition(3);
  }

  /**
   * Ejecuta la lógica de handleRestart( en el flujo del frontend.
   */
  function handleRestart() {
    submissionLock.current = false;
    dispatch({ type: "reset" });
    window.setTimeout(
      () => headingRef.current?.focus({ preventScroll: true }),
      0,
    );
  }

  const zoneLabel =
    assignment?.zone === "terraza" ? "Terraza" : "Interior";
  const tableList = assignment?.tableIds
    .map((tableId) => `mesa ${tableId}`)
    .join(", ");
  const tableSummary =
    draft.tablePreference?.kind === "specific"
      ? assignment && assignment.tableIds.length > 1
        ? `Mesa ${draft.tablePreference.tableId} y ${
            assignment.tableIds.length - 1
          } ${
            assignment.tableIds.length === 2 ? "mesa más" : "mesas más"
          } (${zoneLabel})`
        : `Mesa ${draft.tablePreference.tableId}`
      : tableList
        ? `Asignación automática: ${tableList} (${zoneLabel})`
        : "Asignación automática";

  return (
    <main className={`container ${styles.page}`}>
      <div className={styles.content}>
        <div className={styles.intro}>
          <div className={styles.title}>
            <span
              className={`${styles.flourish} ${styles.flourishLeft}`}
              aria-hidden="true"
            />
            <h1>Reserva tu mesa</h1>
            <span className={styles.flourish} aria-hidden="true" />
          </div>
          <StepProgress currentStep={state.step} />
          <p className={styles.demoNotice}>
            Demostración: no se creará una reserva real ni se guardarán datos.
          </p>
        </div>

        <section
          className={styles.stepPanel}
          aria-labelledby="reservation-step-title"
          aria-busy={interactionsDisabled || state.isSubmitting}
        >
          <div className={styles.stepBody} data-phase={state.phase}>
            <div className={styles.stepHeader}>
              <h2
                id="reservation-step-title"
                ref={headingRef}
                tabIndex={-1}
              >
                {state.confirmationCode
                  ? "Reserva confirmada"
                  : STEP_TITLES[state.step]}
              </h2>
              {state.step > 1 && !state.confirmationCode && (
                <button
                  className={styles.backButton}
                  type="button"
                  disabled={interactionsDisabled || state.isSubmitting}
                  onClick={handleBack}
                >
                  <span aria-hidden="true">←</span>
                  Volver
                </button>
              )}
            </div>

            {state.confirmationCode ? (
              <div className={styles.confirmation}>
                <p>
                  Esta demostración no ha creado una reserva real.
                </p>
                <p>
                  Código de simulación: <strong>{state.confirmationCode}</strong>
                </p>
                <p className={styles.confirmationNote}>
                  No se ha enviado información a un servidor ni se han guardado
                  datos personales.
                </p>
                <button
                  className={styles.restartButton}
                  type="button"
                  onClick={handleRestart}
                >
                  Hacer otra reserva
                </button>
              </div>
            ) : (
              <>
                {state.step === 1 && (
                  <ReservationPeopleStep
                    selectedCount={draft.guestCount}
                    maxGuests={configuration.reservation.maxGuests}
                    disabled={interactionsDisabled}
                    onSelect={(guestCount) =>
                      updateSelection({ ...draft, guestCount })
                    }
                  />
                )}
                {state.step === 2 && (
                  <ReservationDateStep
                    today={today}
                    timeZone={configuration.reservation.timeZone}
                    selectedDate={draft.date}
                    todayAvailable={dateOptionsAvailability.today}
                    tomorrowAvailable={dateOptionsAvailability.tomorrow}
                    disabled={interactionsDisabled}
                    onSelect={handleSelectDate}
                  />
                )}
                {state.step === 3 && (
                  <ReservationTimeStep
                    slots={timeSlots}
                    selectedTime={draft.time}
                    disabled={interactionsDisabled}
                    onSelect={handleSelectTime}
                    onChangeDate={() => beginTransition(2)}
                  />
                )}
                {state.step === 4 && (
                  <ReservationTableStep
                    tables={availableTables}
                    preference={draft.tablePreference}
                    automaticAvailable={Boolean(automaticAssignment)}
                    disabled={interactionsDisabled}
                    onSelect={handleSelectTable}
                    onChangeTime={() => beginTransition(3)}
                  />
                )}
                {state.step === 5 && (
                  <ReservationContactStep
                    draft={draft}
                    timeZone={configuration.reservation.timeZone}
                    errors={state.errors}
                    disabled={interactionsDisabled}
                    isSubmitting={state.isSubmitting}
                    tableSummary={tableSummary}
                    onChange={(field, value) =>
                      dispatch({ type: "update-contact", field, value })
                    }
                    onSubmit={handleSubmit}
                    onReviewAvailability={handleReviewAvailability}
                  />
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
