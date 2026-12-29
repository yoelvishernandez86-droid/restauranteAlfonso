import { useState } from "react";
import { managerFlow } from "../../services/staffFlow.ts";
import { accountError } from "../../services/accountFlow.ts";
import type { CustomerProfile } from "../../services/account-api.ts";
import styles from "./Account.module.css";
type Device = { id: string; label: string; authorized_at: string; revoked_at: string | null };
export default function ManagerTools({ disabled }: { disabled: boolean }) {
  const [devices, setDevices] = useState<Device[] | null>(null), [customers, setCustomers] = useState<CustomerProfile[] | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [page, setPage] = useState(1);
  async function load(kind: "devices" | "customers", nextPage = page) {
    if (disabled || busy) return; setBusy(true); setError("");
    try {
      if (kind === "devices") setDevices(await managerFlow.api.transport.request("manager/devices/", data => (data as { devices: Device[] }).devices));
      else { setCustomers(await managerFlow.api.transport.request(`manager/customers/?page=${nextPage}`, data => (data as { customers: CustomerProfile[] }).customers)); setPage(nextPage); }
    } catch (e) { setError(accountError(e)); setDevices(null); setCustomers(null); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    const csrf = managerFlow.getSnapshot().session?.csrf_token; if (!csrf || disabled || busy) return;
    setBusy(true); setError("");
    try { await managerFlow.api.transport.request(`manager/devices/${id}/revoke/`, data => data, { body: "{}", csrf }); setDevices(null); }
    catch (e) { setError(accountError(e)); }
    finally { setBusy(false); }
  }
  return <section className={styles.page} aria-label="Gestión del encargado"><h2>Cuentas y accesos</h2><p>Para autorizar una tablet, abre «Personal» en ese dispositivo e introduce tu acceso de encargado. La sesión resultante tendrá exclusivamente permisos operativos.</p><div className={styles.actions}><button disabled={disabled || busy} onClick={() => { void load("devices"); }}>Consultar dispositivos</button><button disabled={disabled || busy} onClick={() => { void load("customers"); }}>Consultar clientes</button><button disabled={disabled || busy} onClick={() => { setDevices(null); setCustomers(null); }}>Ocultar datos</button></div>{error && <p role="alert">{error}</p>}
    {devices?.map(d => <article key={d.id} className={styles.card}><h3>{d.label}</h3><p>{d.id}</p><p>{d.revoked_at ? "Revocado" : "Autorizado"}</p>{!d.revoked_at && <button disabled={disabled || busy} onClick={() => { void revoke(d.id); }}>Revocar este dispositivo</button>}</article>)}
    {customers && <><div className={styles.grid}>{customers.map(c => <article className={styles.card} key={c.id}><h3>{c.full_name}</h3><p>{c.email}</p><p>{c.mobile}</p><p>Ausencias registradas: {c.no_show_count}</p></article>)}</div><div className={styles.actions}><button disabled={disabled || busy || page === 1} onClick={() => { void load("customers", page - 1); }}>Clientes anteriores</button><span>Página {page}</span><button disabled={disabled || busy || customers.length < 25} onClick={() => { void load("customers", page + 1); }}>Clientes siguientes</button></div></>}
  </section>;
}
