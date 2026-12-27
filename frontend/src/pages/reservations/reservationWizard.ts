/**
 * Define el estado y las transiciones del asistente de reserva de cinco pasos.
 * Reservas.tsx despacha acciones y programa los tiempos de salida y entrada;
 * este reducer solo transforma datos, sin temporizadores ni consultas al motor.
 * El borrador conserva las elecciones y el contacto mientras se retrocede.
 * Al aceptar una selección nueva, la página reconcilia su disponibilidad en el servicio.
 * La API aporta la confirmación; este reducer no crea códigos ni decide disponibilidad.
 */

import type {
  ReservationDraft,
  ReservationFormErrors,
} from "../../types/reservation.type";

/**
 * Posición del asistente: comensales, fecha, hora, mesa y contacto, en ese orden.
 */
export type ReservationStep = 1 | 2 | 3 | 4 | 5;

/** Fase visual que impide encadenar selecciones mientras cambia el paso activo. */
type TransitionPhase = "ready" | "exiting" | "entering";

/**
 * Estado temporal de una sesión del formulario, gestionado por useReducer.
 * targetStep solo tiene valor durante la salida; step cambia al comenzar la entrada.
 * errors contiene mensajes por campo o de disponibilidad, y isSubmitting bloquea
 * el envío. confirmationCode identifica el resultado confirmado por la API.
 */
export type ReservationWizardState = {
  step: ReservationStep;
  phase: TransitionPhase;
  targetStep: ReservationStep | null;
  draft: ReservationDraft;
  errors: ReservationFormErrors;
  isSubmitting: boolean;
  confirmationCode: string | null;
};

/**
 * Eventos admitidos por el asistente: navegación animada, edición de contacto,
 * resultados del envío y reinicio. begin-transition recibe el borrador que entrega
 * la página; al retroceder puede conservarlo sin una nueva consulta de disponibilidad.
 * El reducer no calcula disponibilidad ni valida datos personales.
 */
export type ReservationWizardAction =
  | {
      type: "begin-transition";
      targetStep: ReservationStep;
      draft: ReservationDraft;
    }
  | { type: "show-next-step" }
  | { type: "finish-transition" }
  | {
      type: "update-contact";
      field: "name" | "phone" | "observations";
      value: string;
    }
  | { type: "set-errors"; errors: ReservationFormErrors }
  | { type: "begin-submit" }
  | { type: "submit-failure"; errors: ReservationFormErrors }
  | { type: "submit-success"; confirmationCode: string }
  | { type: "reconcile"; draft: ReservationDraft; step?: ReservationStep; errors?: ReservationFormErrors }
  | { type: "reset" };

/** Elecciones aún sin realizar (null) y campos de contacto inicialmente vacíos. */
export const INITIAL_RESERVATION_DRAFT: ReservationDraft = {
  guestCount: null,
  date: null,
  time: null,
  tablePreference: null,
  name: "",
  phone: "",
  observations: "",
};

/** Punto de partida y destino de reset; las actualizaciones crean nuevos objetos. */
export const INITIAL_RESERVATION_STATE: ReservationWizardState = {
  step: 1,
  phase: "ready",
  targetStep: null,
  draft: INITIAL_RESERVATION_DRAFT,
  errors: {},
  isSubmitting: false,
  confirmationCode: null,
};

/**
 * Aplica una acción sin mutar el estado anterior ni ejecutar efectos externos.
 * Ignora inicios de navegación durante una animación y cambios de paso fuera
 * de su fase. Editar un contacto elimina solo el error de ese campo; comenzar
 * una transición o un envío limpia todos los errores anteriores.
 *
 * @param state - Estado actual del asistente, incluido su borrador y fase visual.
 * @param action - Evento discriminado por type con los datos de la actualización.
 * @returns Nuevo estado, o el mismo objeto cuando la transición no corresponde.
 */
export function reservationWizardReducer(
  state: ReservationWizardState,
  action: ReservationWizardAction,
): ReservationWizardState {
  switch (action.type) {
    case "begin-transition":
      if (state.phase !== "ready") return state;
      return {
        ...state,
        draft: action.draft,
        phase: "exiting",
        targetStep: action.targetStep,
        errors: {},
      };
    case "show-next-step":
      // El destino se consume una sola vez; la entrada ya trabaja con el nuevo paso.
      if (state.phase !== "exiting" || state.targetStep === null) return state;
      return {
        ...state,
        step: state.targetStep,
        targetStep: null,
        phase: "entering",
      };
    case "finish-transition":
      return state.phase === "entering"
        ? { ...state, phase: "ready" }
        : state;
    case "update-contact": {
      const errors = { ...state.errors };
      delete errors[action.field];
      return {
        ...state,
        draft: { ...state.draft, [action.field]: action.value },
        errors,
      };
    }
    case "set-errors":
      return { ...state, errors: action.errors };
    case "begin-submit":
      return { ...state, isSubmitting: true, errors: {} };
    case "submit-failure":
      return { ...state, isSubmitting: false, errors: action.errors };
    case "submit-success":
      return {
        ...state,
        isSubmitting: false,
        confirmationCode: action.confirmationCode,
      };
    case "reconcile":
      return { ...state, draft: action.draft, step: action.step ?? state.step, phase: "ready", targetStep: null, errors: action.errors ?? state.errors };
    case "reset":
      return INITIAL_RESERVATION_STATE;
    default: {
      const exhaustiveAction: never = action;
      return exhaustiveAction;
    }
  }
}
