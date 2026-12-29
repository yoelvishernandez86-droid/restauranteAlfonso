import { useEffect, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { accountFlow } from "../../services/accountFlow.ts";
import { managerFlow } from "../../services/staffFlow.ts";
import { reservationFlow } from "../../services/reservationFlow.ts";
import styles from "./Account.module.css";
export default function IdentityOperationGuard({ children }: { children: ReactNode }) {
  const account = useSyncExternalStore(accountFlow.subscribe, accountFlow.hasPending);
  const manager = useSyncExternalStore(managerFlow.subscribe, managerFlow.hasUnresolved);
  const reservation = useSyncExternalStore(reservationFlow.subscribe, reservationFlow.hasPending);
  const location = useLocation();
  const target = account ? "/mi-cuenta" : manager ? "/encargado" : "/reservas";
  const blocked = (account && !location.pathname.startsWith("/mi-cuenta")) || (manager && location.pathname !== "/encargado")
    || (reservation && (location.pathname.startsWith("/mi-cuenta") || ["/personal", "/encargado"].includes(location.pathname)));
  useEffect(() => {
    if (!account && !manager) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); }; window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [account, manager]);
  if (blocked) return <main className={styles.page}><h1>Operación pendiente de comprobar</h1><p className={styles.notice}>La operación puede haberse guardado. Comprueba su resultado con la misma identidad antes de continuar.</p><Link to={target}>Volver a la operación pendiente</Link></main>;
  return children;
}
