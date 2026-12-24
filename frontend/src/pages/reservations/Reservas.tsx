/**
 * Coordina la reserva de comensales, fecha, hora, mesas y datos de contacto.
 * Comparte una misma configuración con la fachada de reservation.service y
 * reconcilia las elecciones al avanzar para descartar dependencias inválidas.
 * reservationWizard concentra el estado; los componentes de cada paso reciben
 * valores controlados y notifican selecciones sin reservar recursos por sí mismos.
 * Los efectos gestionan reloj, foco y animaciones; el envío solo genera un código
 * de demostración y no guarda datos ni comunica con Django.
 */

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

/** Encabezado visible de cada etapa; el resultado simulado usa su propio título. */
const STEP_TITLES: Record<ReservationStep, string> = {
  1: "¿Cuántas personas sois?",
  2: "¿Qué día quieres venir?",
  3: "¿A qué hora?",
  4: "¿Dónde quieres sentarte?",
  5: "¿A nombre de quién?",
};

/** Milisegundos de salida; debe corresponder a step-exit en Reservas.module.css. */
const EXIT_DURATION_MS = 150;
/** Milisegundos de entrada; debe corresponder a step-enter en el mismo CSS Module. */
const ENTER_DURATION_MS = 250;

/**
 * Valida el contacto antes de consultar de nuevo la disponibilidad y enviar.
 * Comprueba el nombre recortado (2–80 caracteres), el teléfono internacional
 * y el máximo de 500 caracteres de observaciones; no modifica el borrador.
 *
 * @param draft - Valores introducidos por el cliente, todavía sin normalizar.
 * @returns Mensajes por campo; un objeto vacío indica que el contacto es válido.
 */
function validateContact(draft: ReservationDraft): ReservationFormErrors {
  const errors: ReservationFormErrors = {};
  const name = draft.name.trim();
  // Se toleran separadores de presentación; la comprobación exige + y 7–15 dígitos.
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
 * Renderiza y controla el asistente y su pantalla de confirmación simulada.
 * Mantiene un reloj local actualizado cada minuto para recalcular disponibilidad,
 * además del estado del reducer y bloqueos síncronos para dobles interacciones.
 *
 * @param props - Propiedades de la página de reserva.
 * @param props.configuration - Inventario y reglas compartidos por todas las consultas;
 * se usan los valores predeterminados si no se proporciona. La fachada los valida.
 * @returns Página con el paso activo o el código de simulación al finalizar.
 * @throws {RangeError} Si la configuración recibida no supera la validación del servicio.
 */
export default function Reservas({
  configuration = DEFAULT_RESTAURANT_CONFIGURATION,
}: {
  configuration?: RestaurantConfiguration;
}) {
  // La identidad de la configuración mantiene estable la fachada entre renderizados.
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
  // Las refs bloquean un segundo evento antes de que React publique el nuevo estado.
  const transitionLock = useRef(false);
  const submissionLock = useRef(false);
  const today = getCanaryDateKey(reference, configuration.reservation.timeZone);
  const tomorrow = addCalendarDays(today, 1);
  const { draft } = state;
  const interactionsDisabled = state.phase !== "ready";

  // Identifica la ruta en la pestaña y restaura el título al abandonarla.
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Reserva tu mesa | Restaurante Alfonso";

    return () => {
      document.title = previousTitle;
    };
  }, []);

  // Refresca hoy/mañana y las franjas; elimina el intervalo al desmontar la página.
  useEffect(() => {
    const intervalId = window.setInterval(() => setReference(new Date()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  // Coordina las fases del reducer con el CSS y respeta la preferencia de movimiento.
  // Cada limpieza cancela el temporizador de la fase que deja de estar activa.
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
      // El encabezado recibe el foco sin desplazar la página al cambiar de etapa.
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

  // Anuncia también el resultado final a quien navega con teclado o lector de pantalla.
  useEffect(() => {
    if (state.confirmationCode) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [state.confirmationCode]);

  // No se consulta una fecha sin comensales: ambos valores condicionan la asignación.
  const timeSlots = useMemo(
    () =>
      draft.date && draft.guestCount
        ? reservationService.getAvailableTimeSlots(draft.date, draft.guestCount, { reference })
        : [],
    [draft.date, draft.guestCount, reference, reservationService],
  );

  // Los accesos rápidos se habilitan si al menos una franja admite al grupo completo.
  const dateOptionsAvailability = useMemo(() => {
    const guestCount = draft.guestCount;
    if (guestCount === null) return { today: false, tomorrow: false };

    /** Indica si el día YYYY-MM-DD conserva alguna asignación automática para el grupo. */
    const hasAvailability = (date: string) =>
      reservationService.getAvailableTimeSlots(date, guestCount, { reference }).some(
        ({ status }) => status === "available",
      );

    return {
      today: hasAvailability(today),
      tomorrow: hasAvailability(tomorrow),
    };
  }, [draft.guestCount, reference, reservationService, today, tomorrow]);

  // Plano y resúmenes derivan de la misma consulta; una mesa disponible puede necesitar
  // agruparse con otras, por lo que su estado no equivale solo a «no ocupada».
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
   * Solicita la salida del paso actual y bloquea eventos repetidos inmediatamente.
   * El efecto de fase mostrará el destino al terminar la animación.
   * @param targetStep - Etapa que se mostrará, entre 1 y 5.
   * @param nextDraft - Borrador que se conserva al navegar; por defecto, el actual.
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
   * Revisa las elecciones dependientes y avanza como máximo hasta contacto.
   * @param nextDraft - Borrador con la nueva selección; el servicio elimina hora o
   * preferencia si han dejado de ser compatibles con fecha, comensales y reloj.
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
   * Acepta una fecha real YYYY-MM-DD que no sea anterior al día del restaurante.
   * @param date - Día elegido desde un acceso rápido o desde el calendario.
   * Esta guarda valida el día; la reconciliación y el siguiente paso resuelven horarios.
   */
  function handleSelectDate(date: string) {
    if (
      !isValidReservationDateKey(date) ||
      isDateBeforeToday(date, today)
    ) return;
    updateSelection({ ...draft, date });
  }

  /**
   * Avanza con una hora que siga habilitada en las franjas calculadas del día.
   * @param time - Hora HH:mm; las opciones inexistentes u ocupadas se ignoran.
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
   * Revalida una elección automática o una mesa de referencia antes de avanzar.
   * @param preference - Preferencia solicitada; una mesa específica debe formar
   * parte de una agrupación válida para todos los comensales o se ignora el evento.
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
   * Retrocede una etapa conservando el borrador; no actúa desde el primer paso.
   */
  function handleBack() {
    if (state.step === 1) return;
    beginTransition((state.step - 1) as ReservationStep);
  }

  /**
   * Impide el envío HTML, valida contacto y vuelve a comprobar la asignación.
   * Mantiene un bloqueo síncrono durante el envío y publica errores o el código
   * simulado mediante el reducer; captura los rechazos de submitMockReservation.
   * Una excepción en la consulta previa de asignación queda fuera de ese try/catch.
   * @param event - Evento submit del formulario de ReservationContactStep.
   * @returns Promesa resuelta al terminar la simulación o mostrar una validación.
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
      // La confirmación usa un instante nuevo: no confía en el último pulso del reloj.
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
   * Regresa a las horas disponibles cuando el envío detecta una selección caducada.
   */
  function handleReviewAvailability() {
    beginTransition(3);
  }

  /**
   * Limpia el bloqueo de envío y reinicia el borrador y el asistente.
   * Difiere el foco hasta que React vuelva a mostrar el primer paso.
   */
  function handleRestart() {
    submissionLock.current = false;
    dispatch({ type: "reset" });
    window.setTimeout(
      () => headingRef.current?.focus({ preventScroll: true }),
      0,
    );
  }

  // El resumen distingue la mesa elegida del conjunto que realmente necesita el grupo.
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
                    onSelect={
                      /** Incorpora el tamaño del grupo y revisa sus elecciones dependientes. */
                      (guestCount) =>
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
                    onChangeDate={
                      /** Vuelve al día conservando el borrador para permitir su revisión. */
                      () => beginTransition(2)}
                  />
                )}
                {state.step === 4 && (
                  <ReservationTableStep
                    tables={availableTables}
                    preference={draft.tablePreference}
                    automaticAvailable={Boolean(automaticAssignment)}
                    disabled={interactionsDisabled}
                    onSelect={handleSelectTable}
                    onChangeTime={
                      /** Vuelve a las horas cuando el plano no ofrece una elección viable. */
                      () => beginTransition(3)}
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
                    onChange={
                      /** Guarda un campo de contacto y elimina solo su error anterior. */
                      (field, value) =>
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
