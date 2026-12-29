import { useEffect, useSyncExternalStore } from "react";
import { accountFlow } from "../services/accountFlow.ts";
import { reservationFlow } from "../services/reservationFlow.ts";
export function useAccount() {
  const state = useSyncExternalStore(accountFlow.subscribe, accountFlow.getSnapshot);
  useEffect(() => { void reservationFlow.loadConfiguration().then(() => accountFlow.loadSession()); }, []);
  return { state, flow: accountFlow };
}
