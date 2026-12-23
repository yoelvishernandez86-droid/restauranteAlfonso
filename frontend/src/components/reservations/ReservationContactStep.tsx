/** Implementación propia del frontend cubierta por esta documentación. */

import { useEffect, type FormEvent } from "react";

import type {
  ReservationDraft,
  ReservationFormErrors,
} from "../../types/reservation.type";
import { formatReservationDate } from "../../utils/reservationDate";
import Button from "../Button/Button";
import styles from "./ReservationSteps.module.css";

/**
 * Describe el tipo o contrato ReservationContactStepProps utilizado por el frontend.
 */
type ReservationContactStepProps = {
  draft: ReservationDraft;
  timeZone: string;
  errors: ReservationFormErrors;
  disabled: boolean;
  isSubmitting: boolean;
  tableSummary: string;
  onChange: (field: "name" | "phone" | "observations", value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onReviewAvailability: () => void;
};

/**
 * Ejecuta la lógica de ReservationContactStep en el flujo del frontend.
 */
export default function ReservationContactStep({
  draft,
  timeZone,
  errors,
  disabled,
  isSubmitting,
  tableSummary,
  onChange,
  onSubmit,
  onReviewAvailability,
}: ReservationContactStepProps) {
  useEffect(() => {
    document
      .querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus({ preventScroll: true });
  }, [errors]);

  return (
    <div className={styles.stepContent}>
      <dl className={styles.summary} aria-label="Resumen de la reserva">
        <div className={styles.summaryItem}>
          <dt>Comensales</dt>
          <dd>{draft.guestCount}</dd>
        </div>
        <div className={styles.summaryItem}>
          <dt>Fecha</dt>
          <dd>{draft.date ? formatReservationDate(draft.date, timeZone) : "—"}</dd>
        </div>
        <div className={styles.summaryItem}>
          <dt>Hora</dt>
          <dd>{draft.time}</dd>
        </div>
        <div className={styles.summaryItem}>
          <dt>Mesa</dt>
          <dd>{tableSummary}</dd>
        </div>
      </dl>

      <form className={styles.form} noValidate onSubmit={onSubmit}>
        <div className={styles.field}>
          <label htmlFor="reservation-name">Nombre</label>
          <input
            id="reservation-name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={80}
            required
            disabled={disabled || isSubmitting}
            value={draft.name}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "reservation-name-error" : undefined}
            onChange={(event) => onChange("name", event.target.value)}
          />
          {errors.name && (
            <p className={styles.error} id="reservation-name-error">
              {errors.name}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <label htmlFor="reservation-phone">
            Teléfono (incluye el prefijo internacional)
          </label>
          <input
            id="reservation-phone"
            name="tel"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            maxLength={24}
            placeholder="+34 600 000 000"
            required
            disabled={disabled || isSubmitting}
            value={draft.phone}
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={
              errors.phone ? "reservation-phone-error" : undefined
            }
            onChange={(event) => onChange("phone", event.target.value)}
          />
          {errors.phone && (
            <p className={styles.error} id="reservation-phone-error">
              {errors.phone}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <label htmlFor="reservation-observations">
            Observaciones (opcional)
          </label>
          <textarea
            id="reservation-observations"
            name="observations"
            maxLength={500}
            rows={3}
            disabled={disabled || isSubmitting}
            value={draft.observations}
            aria-invalid={Boolean(errors.observations)}
            aria-describedby={
              errors.observations
                ? "reservation-observations-error"
                : undefined
            }
            onChange={(event) =>
              onChange("observations", event.target.value)
            }
          />
          {errors.observations && (
            <p className={styles.error} id="reservation-observations-error">
              {errors.observations}
            </p>
          )}
        </div>

        {errors.reservation && (
          <div className={styles.availabilityError}>
            <p className={styles.error} role="alert">
              {errors.reservation}
            </p>
            <button
              className={styles.choiceButton}
              type="button"
              disabled={disabled || isSubmitting}
              onClick={onReviewAvailability}
            >
              Revisar disponibilidad
            </button>
          </div>
        )}

        <Button
          className={styles.confirmButton}
          type="submit"
          disabled={disabled || isSubmitting}
        >
          {isSubmitting ? "Procesando…" : "Confirmar reserva"}
        </Button>
      </form>
    </div>
  );
}
