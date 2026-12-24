/**
 * Presenta la elección de asignación automática o de una mesa de referencia.
 * Reservas suministra los resultados del servicio para la fecha, hora y grupo;
 * este componente transforma los clics del plano en TablePreference.
 * La selección específica puede requerir más mesas, calculadas fuera del plano.
 * Cuando no existe ninguna opción viable, ofrece regresar a la elección de hora.
 */

import type {
  TableAvailability,
  TablePreference,
} from "../../types/reservation.type";
import ReservationTablePlan from "./ReservationTablePlan";
import styles from "./ReservationSteps.module.css";

/**
 * tables indica viabilidad de cada mesa y preference conserva la elección del cliente.
 * automaticAvailable habilita la asignación sin mesa concreta; disabled bloquea
 * las acciones. onSelect comunica una preferencia y onChangeTime vuelve a las horas.
 */
type ReservationTableStepProps = {
  tables: TableAvailability[];
  preference: TablePreference | null;
  automaticAvailable: boolean;
  disabled: boolean;
  onSelect: (preference: TablePreference) => void;
  onChangeTime: () => void;
};

/**
 * Combina el botón de asignación automática con ReservationTablePlan, sin estado propio.
 * El mensaje de falta de mesas exige que fallen ambas alternativas para no ocultar
 * una mesa específica todavía viable.
 * @param props - Opciones calculadas y acciones de selección o regreso.
 * @returns Elección de mesa y ayuda para recuperar disponibilidad.
 */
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
        onClick={
          /** Deja la elección del conjunto de mesas a las prioridades del motor. */
          () => onSelect({ kind: "automatic" })}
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
        onSelect={
          /** Adapta el identificador del plano a una preferencia específica de reserva. */
          (tableId) => onSelect({ kind: "specific", tableId })}
      />
    </div>
  );
}
