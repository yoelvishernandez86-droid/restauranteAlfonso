import { useEffect, useSyncExternalStore } from "react";
import { accountFlow } from "../services/accountFlow.ts";
import { reservationFlow } from "../services/reservationFlow.ts";
export function useAccount() {
  const state = useSyncExternalStore(accountFlow.subscribe, accountFlow.getSnapshot);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void reservationFlow.loadConfiguration().then(() => { if (active) return accountFlow.loadSession(true); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { state, flow: accountFlow };
}
