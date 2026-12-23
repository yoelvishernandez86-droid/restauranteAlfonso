/** Implementación propia del frontend cubierta por esta documentación. */

import type {
  ReservationDraft,
  ReservationFormErrors,
} from "../../types/reservation.type";

/**
 * Describe el tipo o contrato ReservationStep utilizado por el frontend.
 */
export type ReservationStep = 1 | 2 | 3 | 4 | 5;

/** Contrato o tipo TransitionPhase usado por la lógica del frontend. */
type TransitionPhase = "ready" | "exiting" | "entering";

/**
 * Describe el tipo o contrato ReservationWizardState utilizado por el frontend.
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
 * Describe el tipo o contrato ReservationWizardAction utilizado por el frontend.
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
  | { type: "reset" };

/** Constante exportada INITIAL_RESERVATION_DRAFT usada por el flujo de reservas. */
export const INITIAL_RESERVATION_DRAFT: ReservationDraft = {
  guestCount: null,
  date: null,
  time: null,
  tablePreference: null,
  name: "",
  phone: "",
  observations: "",
};

/** Constante exportada INITIAL_RESERVATION_STATE usada por el flujo de reservas. */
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
 * Ejecuta la lógica de reservationWizardReducer en el flujo del frontend.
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
    case "reset":
      return INITIAL_RESERVATION_STATE;
    default: {
      const exhaustiveAction: never = action;
      return exhaustiveAction;
    }
  }
}
