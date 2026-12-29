import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { accountFlow, accountError } from "../../services/accountFlow.ts";
import type { CustomerReservation } from "../../services/account-api.ts";
import type { ConfigurationDTO, SlotsDTO, TablesDTO } from "../../types/reservation-api.type.ts";
import styles from "./Account.module.css";
import { adaptConfiguration } from "../../services/reservation-api.ts";

export default function ReservationEditor({ reservation, locked, onClose }: { reservation: CustomerReservation; locked: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [configuration, setConfiguration] = useState<ConfigurationDTO | null>(null);
  const [date, setDate] = useState(reservation.local_date), [time, setTime] = useState(reservation.local_time);
  const [guests, setGuests] = useState(String(reservation.guest_count));
  const [name, setName] = useState(reservation.name), [phone, setPhone] = useState(reservation.phone), [notes, setNotes] = useState(reservation.notes);
  const [preference, setPreference] = useState(reservation.preference.kind === "specific" ? String(reservation.preference.table_id) : "automatic");
  const [slots, setSlots] = useState<{ key: string; data: SlotsDTO } | null>(null);
  const [tables, setTables] = useState<{ key: string; data: TablesDTO } | null>(null);
  const [error, setError] = useState("");
  const slotKey = JSON.stringify([date, guests]), tableKey = JSON.stringify([date, time, guests, preference]);
  const availableSlots = slots?.key === slotKey ? slots.data : null;
  const availableTables = tables?.key === tableKey ? tables.data : null;
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  useEffect(() => { let active = true; accountFlow.api.configuration().then(c => { if (active) setConfiguration(c); }).catch(e => { if (active) setError(accountError(e)); }); return () => { active = false; }; }, []);
  useEffect(() => {
    if (locked || !date || !Number.isInteger(Number(guests)) || Number(guests) < 1) return;
    const controller = new AbortController(); let active = true;
    accountFlow.api.slots(date, Number(guests), reservation.id, controller.signal).then(data => { if (active) { setSlots({ key: slotKey, data }); setError(""); } }).catch(e => { if (active) setError(accountError(e)); });
    return () => { active = false; controller.abort(); };
  }, [date, guests, reservation.id, locked, slotKey]);
  useEffect(() => {
    if (locked || !date || !time || !availableSlots) return;
    const controller = new AbortController(); let active = true;
    accountFlow.api.tables({ date, time, guest_count: Number(guests), preference: preference === "automatic" ? { kind: "automatic" } : { kind: "specific", table_id: Number(preference) } }, reservation.id, controller.signal).then(data => { if (active) { setTables({ key: tableKey, data }); setError(""); } }).catch(e => { if (active) setError(accountError(e)); });
    return () => { active = false; controller.abort(); };
  }, [date, time, guests, preference, reservation.id, locked, tableKey, availableSlots]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!availableTables?.requested_assignment || !configuration) return;
    await accountFlow.save(reservation, "edit", { date, time, guest_count: Number(guests), name, phone, notes,
      preference: preference === "automatic" ? { kind: "automatic" } : { kind: "specific", table_id: Number(preference) },
      expected_revision: reservation.revision, expected_configuration_id: availableTables.configuration_id }, adaptConfiguration(configuration));
    if (!accountFlow.hasPending()) onClose();
  }
  return <dialog ref={dialog} className={`${styles.page} ${styles.dialog}`} aria-labelledby="customer-edit-title" onCancel={event => { if (locked) event.preventDefault(); else onClose(); }}>
    <h2 id="customer-edit-title">Modificar mi reserva</h2><p>El contacto de esta reserva puede ser diferente al de tu perfil.</p>
    {error && <p role="alert">{error}</p>}
    <form className={styles.form} onSubmit={event => { void submit(event); }}>
      <label>Fecha<input type="date" required value={date} onChange={e => setDate(e.target.value)} disabled={locked} /></label>
      <label>Comensales<input type="number" min={configuration?.min_guests ?? 1} max={configuration?.max_guests} required value={guests} onChange={e => setGuests(e.target.value)} disabled={locked} /></label>
      <label>Hora<select required value={time} onChange={e => setTime(e.target.value)} disabled={locked || !availableSlots}><option value="">Elige una hora</option>{availableSlots?.slots.map(s => <option key={s.time} disabled={s.status !== "available"} value={s.time}>{s.time}{s.status !== "available" ? " · No disponible" : ""}</option>)}</select></label>
      <label>Preferencia de mesa<select value={preference} onChange={e => setPreference(e.target.value)} disabled={locked}><option value="automatic">Asignación automática</option>{configuration?.tables.map(t => <option value={t.id} key={t.id}>Mesa {t.number} · {t.zone}</option>)}</select></label>
      <label>Nombre de contacto<input autoComplete="name" maxLength={80} required value={name} onChange={e => setName(e.target.value)} disabled={locked} /></label>
      <label>Móvil de contacto<input type="tel" autoComplete="tel" maxLength={24} required value={phone} onChange={e => setPhone(e.target.value)} disabled={locked} /></label>
      <label>Observaciones<textarea maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} disabled={locked} /></label>
      <p role="status">{availableTables?.requested_assignment ? "Disponible. Comprobaremos de nuevo al guardar." : "Consulta una combinación disponible para guardar."}</p>
      <div className={styles.actions}><button type="button" disabled={locked} onClick={onClose}>Volver</button><button type="submit" disabled={locked || !availableTables?.requested_assignment}>Guardar reserva</button></div>
    </form>
  </dialog>;
}
