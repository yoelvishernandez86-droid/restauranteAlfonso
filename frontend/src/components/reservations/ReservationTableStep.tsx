import type {
  TableAvailability,
  TablePreference,
} from "../../types/reservation.type";
import ReservationTablePlan from "./ReservationTablePlan";
import styles from "./ReservationSteps.module.css";

type ReservationTableStepProps = {
  tables: TableAvailability[];
  preference: TablePreference | null;
  automaticAvailable: boolean;
  disabled: boolean;
  onSelect: (preference: TablePreference) => void;
  onChangeTime: () => void;
};

export default function ReservationTableStep({
  tables,
  preference,
  automaticAvailable,
  disabled,
  onSelect,
  onChangeTime,
}: ReservationTableStepProps) {
  const selectedTableId =
    preference?.kind === "specific" ? preference.tableId : null;

  return (
    <div className={`${styles.stepContent} ${styles.tableStepContent}`}>
      <button
        className={`${styles.choiceButton} ${styles.automaticChoice}`}
        type="button"
        disabled={disabled || !automaticAvailable}
        aria-pressed={preference?.kind === "automatic"}
        onClick={() => onSelect({ kind: "automatic" })}
      >
        Cualquier mesa disponible
      </button>

      <p className={styles.tableSeparator}>O elige tu mesa</p>

      {!automaticAvailable && tables.every(({ available }) => !available) && (
        <div className={styles.availabilityError} role="status">
          <p className={styles.statusMessage}>
            No quedan mesas disponibles para esta hora.
          </p>
          <button
            className={styles.choiceButton}
            type="button"
            disabled={disabled}
            onClick={onChangeTime}
          >
            Cambiar hora
          </button>
        </div>
      )}

      <ReservationTablePlan
        tables={tables}
        selectedTableId={selectedTableId}
        disabled={disabled}
        onSelect={(tableId) => onSelect({ kind: "specific", tableId })}
      />
    </div>
  );
}
