/** Implementación propia del frontend cubierta por esta documentación. */

import { useState } from "react";

import styles from "./ReservationSteps.module.css";

/**
 * Describe el tipo o contrato ReservationPeopleStepProps utilizado por el frontend.
 */
type ReservationPeopleStepProps = {
  selectedCount: number | null;
  maxGuests: number;
  disabled: boolean;
  onSelect: (count: number) => void;
};

/**
 * Ejecuta la lógica de ReservationPeopleStep en el flujo del frontend.
 */
export default function ReservationPeopleStep({
  selectedCount,
  maxGuests,
  disabled,
  onSelect,
}: ReservationPeopleStepProps) {
  const [showMore, setShowMore] = useState((selectedCount ?? 0) > 8);

  return (
    <div className={styles.stepContent}>
      <div
        className={styles.choiceGrid}
        role="group"
        aria-label="Número de comensales"
      >
        {Array.from({ length: Math.min(8, maxGuests) }, (_, index) => index + 1).map((count) => (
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

      {maxGuests > 8 && (
        <button
          className={`${styles.choiceButton} ${styles.wideChoice}`}
          type="button"
          disabled={disabled}
          aria-expanded={showMore}
          onClick={() => setShowMore((visible) => !visible)}
        >
          {showMore ? "Ocultar cantidades" : "Más de 8 personas"}
        </button>
      )}

      {showMore && maxGuests > 8 && (
        <div
          className={styles.choiceGrid}
          role="group"
          aria-label={`Selecciona entre 9 y ${maxGuests} personas`}
        >
          {Array.from(
            { length: Math.max(0, maxGuests - 8) },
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
