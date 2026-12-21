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
};

export default function ReservationTableStep({
  tables,
  preference,
  automaticAvailable,
  disabled,
  onSelect,
}: ReservationTableStepProps) {
  const selectedTableId =
    preference?.kind === "specific" ? preference.tableId : null;

  return (
    <div className={styles.stepContent}>
      <p className={styles.description}>
        Puedes dejar que el restaurante asigne una mesa o elegir una disponible.
      </p>

      <button
        className={`${styles.choiceButton} ${styles.automaticChoice}`}
        type="button"
        disabled={disabled || !automaticAvailable}
        aria-pressed={preference?.kind === "automatic"}
        onClick={() => onSelect({ kind: "automatic" })}
      >
        Cualquier mesa disponible
      </button>

      {!automaticAvailable && (
        <p className={styles.statusMessage} role="status">
          No hay una asignación automática disponible para esta hora y este
          grupo.
        </p>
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
