import { useId, useState } from "react";
import styles from "./ReservationArrival.module.css";

export default function ReservationArrival({ disabled, onArrive, buttonLabel = "Registrar llegada", buttonClassName }: {
  disabled: boolean; onArrive: (duration?: number) => void; buttonLabel?: string; buttonClassName?: string;
}) {
  const [duration, setDuration] = useState("");
  const hint = useId();
  return <form className={styles.form} onSubmit={event => {
    event.preventDefault();
    onArrive(duration === "" ? undefined : Number(duration));
  }}>
    <label>Duración estimada desde la llegada (minutos)
      <input type="number" min="1" max="1440" step="1" value={duration} disabled={disabled}
        aria-describedby={hint} onChange={event => setDuration(event.target.value)} />
    </label>
    <small id={hint}>Opcional. En blanco se conserva el final confirmado.</small>
    <button type="submit" className={buttonClassName} disabled={disabled}>{buttonLabel}</button>
  </form>;
}
