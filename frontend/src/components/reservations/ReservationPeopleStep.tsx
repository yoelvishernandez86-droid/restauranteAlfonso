import { useState } from "react";

import { RESERVATION_CONFIG } from "../../services/reservationConfig";
import styles from "./ReservationSteps.module.css";

type ReservationPeopleStepProps = {
  selectedCount: number | null;
  disabled: boolean;
  onSelect: (count: number) => void;
};

export default function ReservationPeopleStep({
  selectedCount,
  disabled,
  onSelect,
}: ReservationPeopleStepProps) {
  const [showMore, setShowMore] = useState((selectedCount ?? 0) > 8);

  return (
    <div className={styles.stepContent}>
      <p className={styles.description}>
        Selecciona el número de comensales para continuar.
      </p>

      <div
        className={styles.choiceGrid}
        role="group"
        aria-label="Número de comensales"
      >
        {Array.from({ length: 8 }, (_, index) => index + 1).map((count) => (
          <button
            key={count}
            className={styles.choiceButton}
            type="button"
            disabled={disabled}
            aria-pressed={selectedCount === count}
            onClick={() => onSelect(count)}
          >
            {count}
          </button>
        ))}
      </div>

      <button
        className={`${styles.choiceButton} ${styles.wideChoice}`}
        type="button"
        disabled={disabled}
        aria-expanded={showMore}
        onClick={() => setShowMore((visible) => !visible)}
      >
        {showMore ? "Ocultar cantidades" : "Más de 8 personas"}
      </button>

      {showMore && (
        <div
          className={styles.choiceGrid}
          role="group"
          aria-label="Selecciona entre 9 y 22 personas"
        >
          {Array.from(
            { length: RESERVATION_CONFIG.maxGuests - 8 },
            (_, index) => index + 9,
          ).map((count) => (
            <button
              key={count}
              className={styles.choiceButton}
              type="button"
              disabled={disabled}
              aria-pressed={selectedCount === count}
              onClick={() => onSelect(count)}
            >
              {count}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
