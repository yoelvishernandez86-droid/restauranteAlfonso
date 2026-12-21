import type { TimeSlotAvailability } from "../../types/reservation.type";
import styles from "./ReservationSteps.module.css";

type ReservationTimeStepProps = {
  slots: TimeSlotAvailability[];
  selectedTime: string | null;
  disabled: boolean;
  onSelect: (time: string) => void;
};

const STATUS_LABELS: Record<TimeSlotAvailability["status"], string> = {
  available: "Disponible",
  limited: "Pocas mesas",
  unavailable: "No disponible",
};

export default function ReservationTimeStep({
  slots,
  selectedTime,
  disabled,
  onSelect,
}: ReservationTimeStepProps) {
  return (
    <div className={styles.stepContent}>
      <p className={styles.description}>
        Elige una hora disponible. Las reservas duran 90 minutos.
      </p>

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
            aria-label={`${time}, ${STATUS_LABELS[status]}`}
            onClick={() => onSelect(time)}
          >
            <span>{time}</span>
            <span className={styles.slotStatus}>{STATUS_LABELS[status]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
