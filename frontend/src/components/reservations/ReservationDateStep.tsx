/**
 * Ofrece hoy, mañana o un calendario dentro del paso de elección de fecha.
 * Reservas calcula si hoy y mañana tienen alguna hora apta para el grupo;
 * aquí solo se presentan esos indicadores y se comunica el día seleccionado.
 * El calendario se despliega localmente y no filtra fechas por disponibilidad.
 * addCalendarDays conserva el avance de día de calendario sin sumar horas.
 */

import { useState } from "react";

import { addCalendarDays } from "../../utils/reservationDate";
import ReservationCalendar from "./ReservationCalendar";
import styles from "./ReservationSteps.module.css";

/**
 * today y selectedDate son días YYYY-MM-DD en la zona del restaurante.
 * Los indicadores de hoy/mañana proceden del servicio para los comensales actuales;
 * disabled bloquea interacciones y onSelect comunica una fecha al contenedor.
 * timeZone se transmite al calendario para sus descripciones accesibles.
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
 * Presenta accesos rápidos y abre inicialmente el calendario si se vuelve a
 * una selección distinta de hoy o mañana. Solo showCalendar es estado propio.
 * @param props - Fecha controlada, disponibilidad rápida, zona y selección.
 * @returns Opciones de día y, cuando se despliega, ReservationCalendar.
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
  // La selección pertenece al asistente; este estado solo controla su presentación.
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
          onClick={
            /** Comunica el día actual del restaurante cuando su acceso está habilitado. */
            () => onSelect(today)}
        >
          Hoy
        </button>
        <button
          className={styles.choiceButton}
          type="button"
          disabled={disabled || !tomorrowAvailable}
          aria-label={`Mañana${tomorrowAvailable ? "" : ", no hay horas disponibles"}`}
          aria-pressed={selectedDate === tomorrow}
          onClick={
            /** Comunica el día de calendario siguiente calculado desde today. */
            () => onSelect(tomorrow)}
        >
          Mañana
        </button>
        <button
          className={`${styles.choiceButton} ${styles.wideChoice}`}
          type="button"
          disabled={disabled}
          aria-expanded={showCalendar}
          aria-controls={showCalendar ? "reservation-calendar" : undefined}
          onClick={
            /** Alterna el calendario sin cambiar la fecha guardada por el asistente. */
            () => setShowCalendar(
              /** Invierte la expansión anterior para admitir clics consecutivos. */
              (visible) => !visible)}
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
