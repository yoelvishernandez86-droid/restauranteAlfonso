/**
 * Recoge el tamaño del grupo en el primer paso del asistente de reservas.
 * El límite procede de la configuración que recibe Reservas, sin consultar
 * todavía horarios, sillas libres ni combinaciones de mesas.
 * Muestra hasta ocho cantidades directamente y despliega las restantes.
 * La selección es controlada por el contenedor; solo la expansión es local.
 */

import { useState } from "react";

import styles from "./ReservationSteps.module.css";

/**
 * selectedCount es la elección actual o null; maxGuests es el límite configurable
 * por reserva, no el inventario de sillas. disabled bloquea todos los controles
 * y onSelect entrega la cantidad entera escogida para reconciliar el borrador.
 */
type ReservationPeopleStepProps = {
  selectedCount: number | null;
  maxGuests: number;
  minGuests?: number;
  disabled: boolean;
  onSelect: (count: number) => void;
};

/**
 * Renderiza cantidades de 1 a maxGuests y conserva visible el tramo adicional
 * cuando se regresa con una elección superior a ocho comensales.
 * @param props - Cantidad controlada, máximo, bloqueo y acción de selección.
 * @returns Botones de cantidades con su estado seleccionado y un desplegable opcional.
 */
export default function ReservationPeopleStep({
  selectedCount,
  maxGuests,
  minGuests = 1,
  disabled,
  onSelect,
}: ReservationPeopleStepProps) {
  // Ocho es el corte de presentación; la capacidad real se valida en el servicio.
  const [showMore, setShowMore] = useState((selectedCount ?? 0) > 8);

  return (
    <div className={styles.stepContent}>
      <div
        className={styles.choiceGrid}
        role="group"
        aria-label="Número de comensales"
      >
        {Array.from({ length: Math.max(0, Math.min(8, maxGuests) - minGuests + 1) },
          /** Genera cantidades desde uno sin superar el máximo configurado. */
          (_, index) => index + minGuests).map(
          /** Presenta una cantidad del tramo visible inicialmente con su estado elegido. */
          (count) => (
          <button
            key={count}
            className={styles.choiceButton}
            type="button"
            disabled={disabled}
            aria-pressed={selectedCount === count}
            onClick={
              /** Entrega esta cantidad al asistente para avanzar al día de la reserva. */
              () => onSelect(count)}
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
          onClick={
            /** Abre o cierra las cantidades superiores a ocho sin alterar la selección. */
            () => setShowMore(
              /** Alterna la expansión a partir del último estado publicado. */
              (visible) => !visible)}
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
            { length: Math.max(0, maxGuests - Math.max(9, minGuests) + 1) },
            /** Continúa la secuencia desde nueve hasta el máximo permitido. */
            (_, index) => index + Math.max(9, minGuests),
          ).map(
          /** Presenta una cantidad adicional con las mismas reglas de bloqueo. */
          (count) => (
            <button
              key={count}
              className={styles.choiceButton}
              type="button"
              disabled={disabled}
              aria-pressed={selectedCount === count}
              onClick={
                /** Selecciona un grupo del tramo desplegable y lo comunica al padre. */
                () => onSelect(count)}
            >
              {count}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
