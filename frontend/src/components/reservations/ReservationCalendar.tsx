/** Implementación propia del frontend cubierta por esta documentación. */

import { useState } from "react";

import {
  addCalendarMonths,
  formatDateKey,
  formatReservationDate,
} from "../../utils/reservationDate";
import styles from "./ReservationCalendar.module.css";

/**
 * Describe el tipo o contrato ReservationCalendarProps utilizado por el frontend.
 */
type ReservationCalendarProps = {
  today: string;
  timeZone: string;
  selectedDate: string | null;
  disabled: boolean;
  onSelect: (date: string) => void;
};

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];

/**
 * Ejecuta la lógica de getInitialMonth( en el flujo del frontend.
 */
function getInitialMonth(dateKey: string) {
  const [year, month] = dateKey.split("-").map(Number);
  return { year, month: month - 1 };
}

/**
 * Ejecuta la lógica de ReservationCalendar en el flujo del frontend.
 */
export default function ReservationCalendar({
  today,
  timeZone,
  selectedDate,
  disabled,
  onSelect,
}: ReservationCalendarProps) {
  const [month, setMonth] = useState(() =>
    getInitialMonth(selectedDate ?? today),
  );
  const todayMonth = today.slice(0, 7);
  const displayedMonth = `${month.year}-${String(month.month + 1).padStart(2, "0")}`;
  const firstWeekday =
    (new Date(Date.UTC(month.year, month.month, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(
    Date.UTC(month.year, month.month + 1, 0),
  ).getUTCDate();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const monthLabel = new Intl.DateTimeFormat("es-ES", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(month.year, month.month, 1, 12)));

  /**
   * Ejecuta la lógica de changeMonth( en el flujo del frontend.
   */
  function changeMonth(offset: number) {
    setMonth((current) =>
      addCalendarMonths(current.year, current.month, offset),
    );
  }

  return (
    <div
      className={styles.calendar}
      role="group"
      aria-label="Calendario de reservas"
    >
      <div className={styles.monthHeader}>
        <button
          className={styles.monthButton}
          type="button"
          onClick={() => changeMonth(-1)}
          disabled={disabled || displayedMonth <= todayMonth}
          aria-label="Mes anterior"
        >
          <span aria-hidden="true">‹</span>
        </button>
        <h3 aria-live="polite">{monthLabel}</h3>
        <button
          className={styles.monthButton}
          type="button"
          onClick={() => changeMonth(1)}
          disabled={disabled}
          aria-label="Mes siguiente"
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>

      <div className={styles.calendarGrid}>
        {WEEKDAYS.map((day) => (
          <span
            key={day}
            className={styles.weekday}
            aria-hidden="true"
          >
            {day}
          </span>
        ))}

        {Array.from({ length: cellCount }, (_, index) => {
          const day = index - firstWeekday + 1;

          if (day < 1 || day > daysInMonth) {
            return <span key={`empty-${index}`} aria-hidden="true" />;
          }

          const date = formatDateKey(month.year, month.month + 1, day);
          const isDisabled = disabled || date < today;
          const isSelected = date === selectedDate;
          const isToday = date === today;
          const dateLabel = formatReservationDate(date, timeZone);

          return (
            <button
              key={date}
              className={[
                styles.day,
                isToday ? styles.today : "",
                isSelected ? styles.selected : "",
              ]
                .filter(Boolean)
                .join(" ")}
              type="button"
              disabled={isDisabled}
              title={dateLabel}
              aria-label={dateLabel}
              aria-pressed={isSelected}
              onClick={() => onSelect(date)}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
