/**
 * Presenta un calendario mensual para elegir el día de una reserva.
 * ReservationDateStep proporciona el día actual del restaurante y recibe la
 * selección; este componente no consulta disponibilidad de mesas ni de horas.
 * El mes visible es estado local, mientras que la fecha elegida es controlada.
 * Los cálculos de cuadrícula usan UTC para evitar desplazamientos del navegador;
 * las etiquetas accesibles se formatean con la zona recibida del restaurante.
 */

import { useState } from "react";

import {
  addCalendarMonths,
  createUtcCalendarDate,
  formatDateKey,
  formatReservationDate,
} from "../../utils/publicReservationDate";
import styles from "./ReservationCalendar.module.css";

/**
 * Contrato del calendario: today y selectedDate son claves YYYY-MM-DD,
 * timeZone se usa en las etiquetas y disabled bloquea días y navegación.
 * onSelect comunica el día al asistente, que decidirá cómo avanzar.
 */
type ReservationCalendarProps = {
  today: string;
  timeZone: string;
  selectedDate: string | null;
  disabled: boolean;
  onSelect: (date: string) => void;
};

/** Abreviaturas españolas en orden de lunes a domingo, igual que la cuadrícula. */
const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];

/**
 * Extrae el mes de una clave de fecha ya validada por el flujo de reserva.
 * @param dateKey - Día YYYY-MM-DD seleccionado o actual.
 * @returns Año completo y mes con índice 0–11, como requiere createUtcCalendarDate.
 */
function getInitialMonth(dateKey: string) {
  const [year, month] = dateKey.split("-").map(Number);
  return { year, month: month - 1 };
}

/**
 * Renderiza semanas completas y deshabilita fechas anteriores a today.
 * Inicializa el mes con la selección existente o el día actual y permite
 * navegar hacia delante sin fijar un horizonte máximo de reserva.
 * @param props - Fechas controladas, zona, bloqueo y notificación de selección.
 * @returns Calendario con navegación mensual y botones de día accesibles.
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
  const displayedMonth = formatDateKey(month.year, month.month + 1, 1).slice(0, 7);
  // getUTCDay empieza en domingo; el desplazamiento alinea el lunes con la columna 0.
  const firstWeekday =
    (createUtcCalendarDate(month.year, month.month, 1).getUTCDay() + 6) % 7;
  const daysInMonth = createUtcCalendarDate(month.year, month.month + 1, 0).getUTCDate();
  // Las celdas vacías completan la primera y última semana sin crear fechas vecinas.
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const monthLabel = new Intl.DateTimeFormat("es-ES", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(createUtcCalendarDate(month.year, month.month, 1));

  /**
   * Desplaza el mes visible, resolviendo también el cambio de año.
   * @param offset - Meses que avanzar (1) o retroceder (-1) desde la cabecera.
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
          onClick={
            /** Retrocede un mes; el botón evita sobrepasar el mes de today. */
            () => changeMonth(-1)}
          disabled={disabled || displayedMonth <= todayMonth}
          aria-label="Mes anterior"
        >
          <span aria-hidden="true">‹</span>
        </button>
        <h3 aria-live="polite">{monthLabel}</h3>
        <button
          className={styles.monthButton}
          type="button"
          onClick={
            /** Avanza un mes sin modificar todavía el día seleccionado. */
            () => changeMonth(1)}
          disabled={disabled || (month.year === 9999 && month.month === 11)}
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

        {Array.from({ length: cellCount },
        /** Construye un día o un hueco de la cuadrícula; index parte de cero. */
        (_, index) => {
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
              onClick={
                /** Comunica la clave YYYY-MM-DD de este día habilitado. */
                () => onSelect(date)}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
