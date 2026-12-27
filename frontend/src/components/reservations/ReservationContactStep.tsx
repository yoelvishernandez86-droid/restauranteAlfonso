/**
 * Muestra el resumen y recoge el contacto en la última etapa de la reserva.
 * El flujo compartido mantiene el borrador y confirma mediante la API;
 * este componente comunica cambios sin mantener una copia local de los datos.
 * Los mensajes recibidos enlazan cada campo con su error y el efecto lleva el
 * foco al primer elemento inválido después de una validación.
 * Un error de disponibilidad ofrece volver a las horas antes de reintentar.
 */

import { useEffect, type FormEvent } from "react";

import type {
  ReservationDraft,
  ReservationFormErrors,
} from "../../types/reservation.type";
import { formatReservationDate } from "../../utils/publicReservationDate";
import Button from "../Button/Button";
import styles from "./ReservationSteps.module.css";

/**
 * Datos controlados del formulario y acciones de su contenedor.
 * draft contiene elecciones y contacto; tableSummary describe la agrupación calculada.
 * timeZone formatea la fecha, errors identifica mensajes por campo o reserva,
 * disabled bloquea los controles e isSubmitting identifica un envío en curso.
 * onChange actualiza un campo; onSubmit y onReviewAvailability delegan al asistente.
 */
type ReservationContactStepProps = {
  draft: ReservationDraft;
  timeZone: string;
  errors: ReservationFormErrors;
  disabled: boolean;
  isSubmitting: boolean;
  tableSummary: string;
  canSubmit?: boolean;
  reviewLabel?: string;
  reviewDisabled?: boolean;
  onChange: (field: "name" | "phone" | "observations", value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onReviewAvailability: () => void;
};

/**
 * Renderiza el contacto y el resumen sin aplicar reglas de asignación propias.
 * La validación HTML está desactivada para presentar los mensajes del contenedor.
 * @param props - Borrador, errores, bloqueos y callbacks del asistente.
 * @returns Resumen y formulario, con recuperación de disponibilidad si hay error.
 */
export default function ReservationContactStep({
  draft,
  timeZone,
  errors,
  disabled,
  isSubmitting,
  tableSummary,
  canSubmit = true,
  reviewLabel = "Revisar disponibilidad",
  reviewDisabled = false,
  onChange,
  onSubmit,
  onReviewAvailability,
}: ReservationContactStepProps) {
  // Los errores se publican tras enviar: enfocar el primero permite corregirlo
  // con teclado. La búsqueda actual abarca el documento, no solo este formulario.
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
            onChange={
              /** Entrega el nombre tal como se escribe; el contenedor valida su longitud. */
              (event) => onChange("name", event.target.value)}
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
            onChange={
              /** Conserva prefijo y separadores del teléfono para la validación del padre. */
              (event) => onChange("phone", event.target.value)}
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
            onChange={
              /** Actualiza el texto opcional de observaciones sin transformar su contenido. */
              (event) =>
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
              disabled={disabled || isSubmitting || reviewDisabled}
              onClick={onReviewAvailability}
            >
              {reviewLabel}
            </button>
          </div>
        )}

        <Button
          className={styles.confirmButton}
          type="submit"
          disabled={disabled || isSubmitting || !canSubmit}
        >
          {isSubmitting ? "Procesando…" : "Confirmar reserva"}
        </Button>
      </form>
    </div>
  );
}
