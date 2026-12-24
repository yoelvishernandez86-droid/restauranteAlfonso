/**
 * Representa el avance del asistente mediante cinco segmentos y una barra ARIA.
 * Reservas proporciona la etapa actual; este indicador no permite navegar.
 * Los segmentos hasta el paso activo se colorean con StepProgress.module.css.
 * El total debe corresponder a las cinco etapas definidas en reservationWizard.
 * La confirmación reutiliza el último paso, sin añadir una sexta etapa.
 */

import styles from "./StepProgress.module.css";

/**
 * currentStep es la posición 1–5 del asistente; el componente confía en ese rango.
 */
type StepProgressProps = {
  currentStep: number;
};

/** Comensales, fecha, hora, mesa y contacto; también fija el máximo anunciado por ARIA. */
const TOTAL_STEPS = 5;

/**
 * Renderiza progreso visual y texto accesible sin estado ni efectos propios.
 * @param props - Paso actual gestionado por el reducer del asistente.
 * @returns Barra con cinco segmentos decorativos y su posición anunciable.
 */
export default function StepProgress({ currentStep }: StepProgressProps) {
  return (
    <div
      className={styles.progress}
      role="progressbar"
      aria-label="Progreso de la reserva"
      aria-valuemin={1}
      aria-valuemax={TOTAL_STEPS}
      aria-valuenow={currentStep}
      aria-valuetext={`Paso ${currentStep} de ${TOTAL_STEPS}`}
    >
      {Array.from({ length: TOTAL_STEPS },
        /** Marca los segmentos hasta el paso activo; index usa base cero. */
        (_, index) => (
        <span
          key={index}
          className={`${styles.segment} ${
            index < currentStep ? styles.completed : ""
          }`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
