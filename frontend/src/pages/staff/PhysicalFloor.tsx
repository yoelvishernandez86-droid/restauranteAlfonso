import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { occupancyFlow as flow } from "../../services/occupancyFlow.ts";
import { staffFlow } from "../../services/staffFlow.ts";
import type { Floor, Occupancy } from "../../services/occupancy-api.ts";
import ReservationTablePlan from "../../components/reservations/ReservationTablePlan.tsx";
import ReservationArrival from "./ReservationArrival.tsx";
import styles from "./PhysicalFloor.module.css";

const localTime = (instant: string, zone: string) => new Date(instant).toLocaleTimeString("es-ES", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
function OccupancyEditor({ occupancy, floor, disabled, onClose }: { occupancy: Occupancy; floor: Floor; disabled: boolean; onClose: () => void }) {
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const [tables, setTables] = useState(occupancy.table_ids), [guests, setGuests] = useState(occupancy.guest_count);
  const [minutes, setMinutes] = useState(Math.max(0, Math.ceil((Date.parse(occupancy.estimated_end_at) - Date.parse(floor.calculated_at)) / 60000)));
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const locked = disabled || state.pending || state.busy;
  const sameResources = tables.every(id => occupancy.table_ids.includes(id)) && guests <= occupancy.guest_count;
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  async function save(action: "edit" | "release", values: object = {}) {
    const ok = await flow.save(`${occupancy.id}/${action}/`, { expected_revision: occupancy.revision,
      ...(action === "edit" ? { expected_configuration_id: floor.configuration_id, confirm_conflicts: confirm && sameResources } : {}), ...values });
    if (ok) { onClose(); void staffFlow.refresh(true); }
  }
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="physical-edit-title" onCancel={event => { if (state.busy) event.preventDefault(); else onClose(); }}>
    <h2 id="physical-edit-title">Gestionar ocupación</h2><p>Inicio: {localTime(occupancy.started_at, floor.time_zone)} · Final estimado: {localTime(occupancy.estimated_end_at, floor.time_zone)}</p>
    {occupancy.overdue && <p className={styles.notice}>Estimación superada. Las mesas siguen ocupadas hasta que actualices la estimación o las liberes.</p>}
    {state.error && <p role="alert" className={styles.notice}>{state.error}</p>}
    {state.pending && <p role="status">Conservamos esta operación. Cierra el diálogo para comprobar la sesión o repetir la misma solicitud desde el plano.</p>}
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void save("edit", { table_ids: tables, guest_count: guests, estimated_end_at: new Date(Date.parse(floor.calculated_at) + minutes * 60000).toISOString() }); }}>
      <fieldset disabled={locked}><legend>Mesas de esta ocupación</legend><p>Añade o retira mesas; para trasladar el grupo, selecciona las mesas de destino.</p><div className={styles.tableChoices}>{floor.tables.map(table => <button key={table.id} type="button" aria-pressed={tables.includes(table.id)} disabled={!!table.occupancy_id && table.occupancy_id !== occupancy.id} onClick={() => setTables(ids => ids.includes(table.id) ? ids.filter(id => id !== table.id) : [...ids, table.id])}>Mesa {table.number}</button>)}</div>
        <div className={styles.fields}><label>Comensales<input type="number" min="1" required value={guests} onChange={event => setGuests(Number(event.target.value))} /></label><label>Minutos estimados restantes<input type="number" min="1" max="1440" required value={minutes} onChange={event => setMinutes(Number(event.target.value))} /></label></div>
        {["OCCUPANCY_CONFLICT", "INSUFFICIENT_CHAIRS"].includes(state.code) && sameResources && <label className={styles.check}><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)} />Los clientes siguen aquí: confirmar el sobrepaso real con las mesas y comensales ya presentes.</label>}
        <div className={styles.actions}><button type="submit" disabled={!tables.length || guests < 1 || minutes < 1}>Guardar ocupación</button><button type="button" onClick={() => { void save("edit", { extend_minutes: 15 }); }}>Prolongar 15 minutos</button><button type="button" onClick={() => { void save("release"); }}>Liberar mesas</button></div>
      </fieldset>
      <button type="button" disabled={state.busy} onClick={onClose}>Cerrar ocupación</button>
    </form>
  </dialog>;
}

export default function PhysicalFloor({ disabled }: { disabled: boolean }) {
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const session = useSyncExternalStore(staffFlow.subscribe, staffFlow.getSnapshot).session;
  const [tables, setTables] = useState<number[]>([]), [guests, setGuests] = useState(2), [duration, setDuration] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null), [wait, setWait] = useState(0);
  const floor = state.floor, locked = disabled || state.pending || state.busy || wait > 0;
  useEffect(() => { flow.bindSession(session); void flow.load(); return () => flow.bindSession(null); }, [session]);
  useEffect(() => {
    const refresh = () => { if (!disabled && !editing && document.visibilityState === "visible" && navigator.onLine) void flow.load(); };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh); window.addEventListener("online", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [disabled, editing]);
  useEffect(() => { const timer = window.setInterval(() => setWait(flow.waitSeconds()), 1000); return () => window.clearInterval(timer); }, []);
  async function occupy(values: object) {
    const ok = await flow.save("", values);
    if (ok) { setTables([]); setDuration(null); void staffFlow.refresh(true); }
  }
  return <section className={styles.panel} aria-labelledby="physical-floor-title"><div className={styles.title}><div><h1 id="physical-floor-title">Ocupación del restaurante</h1><p>Toca mesas libres para ocuparlas o una mesa ocupada para gestionar su grupo.</p></div><button disabled={locked || state.loading} onClick={() => { void flow.load(); }}>Actualizar plano</button></div>
    {state.error && !editing && <p role="alert" className={styles.notice}>{state.error}</p>}
    {state.message && <p role="status" className={styles.notice}>{state.message}</p>}
    {wait > 0 && <p role="status">Espera {wait} segundos.</p>}
    {state.pending && <div className={styles.notice}><p>Hay una operación de ocupación pendiente de comprobar. Conservamos la solicitud original para esta tablet.</p><div className={styles.actions}><button disabled={state.busy || wait > 0} onClick={() => { void staffFlow.loadSession(true); }}>Comprobar sesión de la tablet</button><button disabled={state.busy || state.blocked || wait > 0} onClick={() => { void flow.retry().then(ok => { if (ok) { setEditing(null); setTables([]); void staffFlow.refresh(true); } }); }}>Repetir operación de ocupación</button></div></div>}
    {state.loading && !floor && <p role="status">Cargando plano…</p>}
    {floor && <><p className={styles.muted}>Hora del restaurante: {localTime(floor.calculated_at, floor.time_zone)} · {floor.time_zone}</p>
      <ReservationTablePlan tables={floor.tables.map(t => ({ ...t, normalChairCount: t.normal_chair_count, available: true }))} selectedTableId={null} selectedTableIds={tables} disabled={locked}
        physicalStates={Object.fromEntries(floor.tables.map(t => [t.id, t.state]))} onSelect={id => {
          const table = floor.tables.find(t => t.id === id)!;
          if (table.occupancy_id) { setEditing(table.occupancy_id); return; }
          setTables(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
        }} />
      {tables.length > 0 && <form className={styles.form} onSubmit={event => { event.preventDefault(); void occupy({ table_ids: tables, guest_count: guests, duration_minutes: duration ?? floor.default_duration_minutes, expected_configuration_id: floor.configuration_id }); }}>
        <fieldset disabled={locked}><legend>Ocupar mesas {tables.map(id => floor.tables.find(t => t.id === id)?.number).join(", ")}</legend><div className={styles.fields}><label>Comensales sin reserva<input type="number" min="1" required value={guests} onChange={event => setGuests(Number(event.target.value))} /></label><label>Duración estimada (minutos)<input type="number" min="1" max="1440" required value={duration ?? floor.default_duration_minutes} onChange={event => setDuration(Number(event.target.value))} /></label></div><div className={styles.actions}><button type="submit">Ocupar mesas</button><button type="button" onClick={() => setTables([])}>Limpiar selección</button></div></fieldset>
      </form>}
      {floor.occupancies.some(o => o.overdue) && <p role="status" className={styles.notice}>Hay estimaciones superadas. Las mesas siguen ocupadas y bloquean nuevas asignaciones incompatibles.</p>}
      {floor.alerts.length > 0 && <p role="alert" className={styles.notice}>Hay reservas en riesgo. Actualiza la ocupación real o libera sus mesas; las reservas se mantienen.</p>}
      <section aria-label="Próximas reservas"><h2>Próximas reservas</h2>{floor.reservations.length === 0 ? <p>No hay reservas próximas.</p> : <ul className={styles.upcoming}>{floor.reservations.map(reservation => <li key={reservation.id}><div><strong>{localTime(reservation.starts_at, floor.time_zone)} · {reservation.name}</strong><p>{reservation.guest_count} comensales · Mesas {reservation.table_ids.map(id => floor.tables.find(t => t.id === id)?.number ?? id).join(", ")} · {reservation.confirmation_code}</p></div><ReservationArrival disabled={locked} buttonLabel={`Sentar reserva ${reservation.confirmation_code}`} onArrive={duration => { void occupy({ reservation_id: reservation.id, expected_reservation_revision: reservation.revision, expected_configuration_id: floor.configuration_id, ...(tables.length ? { table_ids: tables } : {}), ...(duration === undefined ? {} : { duration_minutes: duration }) }); }} /></li>)}</ul>}</section>
    </>}
    {floor && editing && floor.occupancies.find(o => o.id === editing) && <OccupancyEditor key={`${editing}:${floor.occupancies.find(o => o.id === editing)!.revision}`} occupancy={floor.occupancies.find(o => o.id === editing)!} floor={floor} disabled={disabled || wait > 0} onClose={() => setEditing(null)} />}
  </section>;
}
