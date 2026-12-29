/** Una lectura en vuelo; polling solo visible, con recuperación de foco y conexión. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { staffFlow } from "../services/staffFlow.ts";

export function useStaff(flow = staffFlow) {
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const [wait, setWait] = useState(flow.waitSeconds());
  useEffect(() => { if (!flow.hasUnresolved()) void flow.loadSession(); }, [flow]);
  const authenticated = state.session?.authenticated;
  useEffect(() => {
    if (!authenticated) return;
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) void flow.refresh(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); };
  }, [authenticated, flow]);
  useEffect(() => {
    const update = () => setWait(flow.waitSeconds());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [state.retryUntil, flow]);
  return { state, flow, wait };
}
