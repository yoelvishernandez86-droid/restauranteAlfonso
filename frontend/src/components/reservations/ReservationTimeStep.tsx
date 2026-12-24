/**
 * Muestra las franjas calculadas para la fecha y el grupo seleccionados.
 * El servicio ya ha aplicado horarios, antelación, sillas y asignación de mesas;
 * este componente presenta sus estados sin recalcular reglas de negocio.
 * Conserva visibles las horas no disponibles si existe alguna opción válida.
 * Si no hay ninguna, sustituye la cuadrícula por una acción para cambiar de día.
 */

import type { TimeSlotAvailability } from "../../types/reservation.type";
import Button from "../Button/Button";
import styles from "./ReservationSteps.module.css";

/**
 * slots contiene horas HH:mm con su estado; selectedTime es la elección controlada.
 * disabled bloquea interacciones, onSelect comunica una hora y onChangeDate
 * devuelve al paso de fecha cuando ninguna franja puede acoger al grupo.
 */
type ReservationTimeStepProps = {
  slots: TimeSlotAvailability[];
  selectedTime: string | null;
  disabled: boolean;
  onSelect: (time: string) => void;
  onChangeDate: () => void;
};

/**
 * Presenta franjas accesibles o la recuperación de una fecha sin disponibilidad.
 * @param props - Horas calculadas, selección, bloqueo y acciones del asistente.
 * @returns Botones horarios o mensaje para elegir otra fecha; no mantiene estado local.
 */
export default function ReservationTimeStep({
  slots,
  selectedTime,
  disabled,
  onSelect,
  onChangeDate,
}: ReservationTimeStepProps) {
  const hasAvailableSlots = slots.some(
    ({ status }) => status === "available",
  );

  if (!hasAvailableSlots) {
    return (
      <div className={styles.stepContent}>
        <p className={styles.statusMessage} role="status">
          No hay horas disponibles para esta fecha.
        </p>
        <Button type="button" disabled={disabled} onClick={onChangeDate}>
          Cambiar fecha
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.stepContent}>
      <div
        className={styles.choiceGrid}
        role="group"
        aria-label="Horas disponibles"
      >
        {slots.map(
          /** Conserva el orden del servicio y deshabilita cada franja no reservable. */
          ({ time, status }) => (
          <button
            key={time}
            className={`${styles.choiceButton} ${styles.slotButton}`}
            type="button"
            disabled={disabled || status === "unavailable"}
            aria-pressed={selectedTime === time}
            aria-label={`${time}, ${
              status === "available" ? "disponible" : "no disponible"
            }`}
            onClick={
              /** Entrega la hora HH:mm al contenedor para revalidar y avanzar. */
              () => onSelect(time)}
          >
            {time}
          </button>
        ))}
      </div>
    </div>
  );
}
