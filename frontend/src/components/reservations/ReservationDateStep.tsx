import { useState } from "react";

import { addCalendarDays } from "../../utils/reservationDate";
import ReservationCalendar from "./ReservationCalendar";
import styles from "./ReservationSteps.module.css";

type ReservationDateStepProps = {
  today: string;
  selectedDate: string | null;
  disabled: boolean;
  onSelect: (date: string) => void;
};

export default function ReservationDateStep({
  today,
  selectedDate,
  disabled,
  onSelect,
}: ReservationDateStepProps) {
  const tomorrow = addCalendarDays(today, 1);
  const [showCalendar, setShowCalendar] = useState(
    Boolean(selectedDate && selectedDate !== today && selectedDate !== tomorrow),
  );

  return (
    <div className={styles.stepContent}>
      <p className={styles.description}>
        Elige una de las opciones para continuar.
      </p>

      <div
        className={styles.choiceGrid}
        role="group"
        aria-label="Fecha de la reserva"
      >
        <button
          className={styles.choiceButton}
          type="button"
          disabled={disabled}
          aria-pressed={selectedDate === today}
          onClick={() => onSelect(today)}
        >
          Hoy
        </button>
        <button
          className={styles.choiceButton}
          type="button"
          disabled={disabled}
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
          aria-controls="reservation-calendar"
          onClick={() => setShowCalendar((visible) => !visible)}
        >
          Otra fecha
        </button>
      </div>

      {showCalendar && (
        <div id="reservation-calendar">
          <ReservationCalendar
            today={today}
            selectedDate={selectedDate}
            onSelect={onSelect}
          />
        </div>
      )}
    </div>
  );
}
