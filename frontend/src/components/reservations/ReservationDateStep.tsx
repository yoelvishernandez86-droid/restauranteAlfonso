/** Implementación propia del frontend cubierta por esta documentación. */

import { useState } from "react";

import { addCalendarDays } from "../../utils/reservationDate";
import ReservationCalendar from "./ReservationCalendar";
import styles from "./ReservationSteps.module.css";

/**
 * Describe el tipo o contrato ReservationDateStepProps utilizado por el frontend.
 */
type ReservationDateStepProps = {
  today: string;
  timeZone: string;
  selectedDate: string | null;
  todayAvailable: boolean;
  tomorrowAvailable: boolean;
  disabled: boolean;
  onSelect: (date: string) => void;
};

/**
 * Ejecuta la lógica de ReservationDateStep en el flujo del frontend.
 */
export default function ReservationDateStep({
  today,
  timeZone,
  selectedDate,
  todayAvailable,
  tomorrowAvailable,
  disabled,
  onSelect,
}: ReservationDateStepProps) {
  const tomorrow = addCalendarDays(today, 1);
  const [showCalendar, setShowCalendar] = useState(
    Boolean(selectedDate && selectedDate !== today && selectedDate !== tomorrow),
  );

  return (
    <div className={styles.stepContent}>
      <div
        className={`${styles.choiceGrid} ${styles.dateChoiceGrid}`}
        role="group"
        aria-label="Fecha de la reserva"
      >
        <button
          className={styles.choiceButton}
          type="button"
          disabled={disabled || !todayAvailable}
          aria-label={`Hoy${todayAvailable ? "" : ", no hay horas disponibles"}`}
          aria-pressed={selectedDate === today}
          onClick={() => onSelect(today)}
        >
          Hoy
        </button>
        <button
          className={styles.choiceButton}
          type="button"
          disabled={disabled || !tomorrowAvailable}
          aria-label={`Mañana${tomorrowAvailable ? "" : ", no hay horas disponibles"}`}
          aria-pressed={selectedDate === tomorrow}
          onClick={() => onSelect(tomorrow)}
        >
          Mañana
        </button>
        <button
          className={`${styles.choiceButton} ${styles.wideChoice}`}
          type="button"
          disabled={disabled}
          aria-expanded={showCalendar}
          aria-controls={showCalendar ? "reservation-calendar" : undefined}
          onClick={() => setShowCalendar((visible) => !visible)}
        >
          Otra fecha
        </button>
      </div>

      {(!todayAvailable || !tomorrowAvailable) && (
        <p className={styles.statusMessage} role="status">
          {!todayAvailable && !tomorrowAvailable
            ? "No hay horas disponibles hoy ni mañana."
            : `No hay horas disponibles ${todayAvailable ? "mañana" : "hoy"}.`}
        </p>
      )}

      {showCalendar && (
        <div id="reservation-calendar">
          <ReservationCalendar
            today={today}
            timeZone={timeZone}
            selectedDate={selectedDate}
            disabled={disabled}
            onSelect={onSelect}
          />
        </div>
      )}
    </div>
  );
}
