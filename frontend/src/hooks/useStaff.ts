/** Una lectura en vuelo; polling solo visible, con recuperación de foco y conexión. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { staffFlow } from "../services/staffFlow.ts";

export function useStaff() {
  const state = useSyncExternalStore(staffFlow.subscribe, staffFlow.getSnapshot);
  const [wait, setWait] = useState(staffFlow.waitSeconds());
  useEffect(() => { if (!staffFlow.hasUnresolved()) void staffFlow.loadSession(); }, []);
  const authenticated = state.session?.authenticated;
  useEffect(() => {
    if (!authenticated) return;
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) void staffFlow.refresh(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); };
  }, [authenticated]);
  useEffect(() => {
    const update = () => setWait(staffFlow.waitSeconds());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [state.retryUntil]);
  return { state, flow: staffFlow, wait };
}
