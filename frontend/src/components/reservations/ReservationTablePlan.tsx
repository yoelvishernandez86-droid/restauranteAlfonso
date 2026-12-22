import type {
  ReservationZone,
  TableAvailability,
} from "../../types/reservation.type";
import styles from "./ReservationTablePlan.module.css";

type ReservationTablePlanProps = {
  tables: TableAvailability[];
  selectedTableId: number | null;
  disabled?: boolean;
  onSelect: (tableId: number) => void;
};

const ZONES: { id: ReservationZone; label: string }[] = [
  { id: "interior", label: "Interior" },
  { id: "terraza", label: "Terraza" },
];

export default function ReservationTablePlan({
  tables,
  selectedTableId,
  disabled = false,
  onSelect,
}: ReservationTablePlanProps) {
  return (
    <div className={styles.plan}>
      <p className={styles.notice}>Plano orientativo, sujeto a cambios.</p>

      <div className={styles.legend} aria-label="Estados de las mesas">
        <span>
          <i className={styles.availableKey} aria-hidden="true" />
          Disponible
        </span>
        <span>
          <i className={styles.selectedKey} aria-hidden="true">
            ✓
          </i>
          Seleccionada
        </span>
        <span>
          <i className={styles.unavailableKey} aria-hidden="true">
            ×
          </i>
          Ocupada
        </span>
      </div>

      <div className={styles.zones}>
        {ZONES.map(({ id, label }) => (
          <section
            key={id}
            className={styles.zone}
            aria-labelledby={`zone-${id}`}
          >
            <h3 id={`zone-${id}`}>{label}</h3>
            <div className={styles.tableGrid}>
              {tables
                .filter((table) => table.zone === id)
                .map((table) => {
                  const selected = table.id === selectedTableId;
                  const state = selected
                    ? "seleccionada"
                    : table.available
                      ? "disponible"
                      : "no disponible";

                  return (
                    <button
                      key={table.id}
                      className={[
                        styles.table,
                        table.available
                          ? styles.available
                          : styles.unavailable,
                        selected ? styles.selected : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      type="button"
                      disabled={disabled || !table.available}
                      aria-pressed={selected}
                      aria-label={`Mesa ${table.id}, ${state}`}
                      onClick={() => onSelect(table.id)}
                    >
                      <span>{table.id}</span>
                      {(!table.available || selected) && (
                        <span className={styles.tableMarker} aria-hidden="true">
                          {selected ? "✓" : "×"}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
