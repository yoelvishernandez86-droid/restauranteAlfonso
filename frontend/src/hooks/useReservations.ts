/** Suscripción React al mismo flujo en memoria utilizado por App, Reservas y Footer. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { reservationFlow } from "../services/reservationFlow.ts";
export function useReservations() {
  const state = useSyncExternalStore(reservationFlow.subscribe, reservationFlow.getSnapshot);
  const [wait, setWait] = useState(0);
  useEffect(() => { void reservationFlow.loadConfiguration(); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setWait(reservationFlow.waitSeconds()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return { state, flow: reservationFlow, wait: Math.max(wait, reservationFlow.waitSeconds()) };
}
