/** Consultas por selección completa; los temporizadores piden otro reloj al servidor. */
import { useEffect } from "react";
import type { ReservationFlow, ReservationFlowState } from "../services/reservationFlow.ts";
export function useAvailability(flow: ReservationFlow, state: ReservationFlowState) {
  const key = flow.queryKey();
  const ready = state.wizard.phase === "ready" && state.configurationStatus === "ready" && !flow.hasPending() && !state.confirmation && flow.waitSeconds() === 0;
  useEffect(() => {
    if (!ready) return;
    // Un error conserva su reintento explícito. Una selección nueva, que quedó
    // en espera de Retry-After, sí debe empezar al terminar el plazo.
    if (flow.getSnapshot().availability.status !== "error") void flow.ensureAvailability();
    const refresh = () => { if (document.visibilityState === "visible") void flow.ensureAvailability(true); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [flow, key, ready]);
}
