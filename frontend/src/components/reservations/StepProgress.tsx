import styles from "./StepProgress.module.css";

type StepProgressProps = {
  currentStep: number;
};

const TOTAL_STEPS = 5;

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
      {Array.from({ length: TOTAL_STEPS }, (_, index) => (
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
