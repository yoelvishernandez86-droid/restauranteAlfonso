/** Implementación propia del frontend cubierta por esta documentación. */

import type { TimeSlotAvailability } from "../../types/reservation.type";
import Button from "../Button/Button";
import styles from "./ReservationSteps.module.css";

/**
 * Describe el tipo o contrato ReservationTimeStepProps utilizado por el frontend.
 */
type ReservationTimeStepProps = {
  slots: TimeSlotAvailability[];
  selectedTime: string | null;
  disabled: boolean;
  onSelect: (time: string) => void;
  onChangeDate: () => void;
};

/**
 * Ejecuta la lógica de ReservationTimeStep en el flujo del frontend.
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
        {slots.map(({ time, status }) => (
          <button
            key={time}
            className={`${styles.choiceButton} ${styles.slotButton}`}
            type="button"
            disabled={disabled || status === "unavailable"}
            aria-pressed={selectedTime === time}
            aria-label={`${time}, ${
              status === "available" ? "disponible" : "no disponible"
            }`}
            onClick={() => onSelect(time)}
          >
            {time}
          </button>
        ))}
      </div>
    </div>
  );
}
