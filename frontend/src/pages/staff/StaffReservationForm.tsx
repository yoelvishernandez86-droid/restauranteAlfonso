/** Formulario rápido: disponibilidad remota, contacto mínimo y detalles opcionales. */
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { StaffFlow } from "../../services/staffFlow.ts";
import { staffError } from "../../services/staffFlow.ts";
import { ReservationAPIError } from "../../services/api.ts";
import type { PublicConfiguration, SlotsDTO } from "../../types/reservation-api.type.ts";
import type { StaffReservation } from "../../types/staff.type.ts";
import { validateContact } from "../../utils/reservationErrors.ts";
import styles from "./StaffPanel.module.css";

export function StaffReservationForm({ flow, day, reservation, locked, wait, onClose }: { flow: StaffFlow; day: string; reservation: StaffReservation | null; locked: boolean; wait: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [configuration, setConfiguration] = useState<PublicConfiguration | null>(null);
  const [configurationError, setConfigurationError] = useState("");
  const [date, setDate] = useState(reservation?.local_date ?? day);
  const [guests, setGuests] = useState(String(reservation?.guest_count ?? 2));
  const [time, setTime] = useState(reservation?.local_time ?? "");
  const [name, setName] = useState(reservation?.name ?? "");
  const [phone, setPhone] = useState(reservation?.phone ?? "");
  const [notes, setNotes] = useState(reservation?.notes ?? "");
  const [origin, setOrigin] = useState<"phone" | "staff_manual">("phone");
  const [preference, setPreference] = useState(reservation?.preference.kind === "specific" ? String(reservation.preference.table_id) : "automatic");
  const [slots, setSlots] = useState<SlotsDTO | null>(null);
  const [slotsError, setSlotsError] = useState("");
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  useEffect(() => {
    let active = true;
    flow.api.configuration().then(result => { if (active) { setConfiguration(result); setConfigurationError(""); } }).catch(error => { if (active) setConfigurationError(staffError(error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol"))); });
    return () => { active = false; };
  }, [flow, reload]);
  useEffect(() => {
    if (!configuration || locked || wait || !date || !Number.isInteger(Number(guests)) || Number(guests) < configuration.minGuests || Number(guests) > configuration.maxGuests) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSlotsLoading(true); setSlotsError("");
      flow.api.slots(date, Number(guests), reservation?.id, controller.signal).then(result => {
        if (!active) return;
        if (result.configuration_id !== configuration.configurationId) { setSlots(null); setSlotsError("La configuración ha cambiado. Actualiza las condiciones antes de guardar."); return; }
        setSlots(result);
      }).catch(error => { if (active && !controller.signal.aborted) { const failure = error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol"); setSlots(null); setSlotsError(staffError(failure)); flow.reportError(failure); } }).finally(() => { if (active) setSlotsLoading(false); });
    }, 200);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [flow, configuration, date, guests, reservation?.id, locked, wait, reload]);
  const validSlots = slots?.date === date && slots.guest_count === Number(guests) && slots.configuration_id === configuration?.configurationId;
  const selectedAvailable = validSlots && slots.slots.some(slot => slot.time === time && slot.status === "available");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || wait || !configuration || !selectedAvailable || slotsLoading) return;
    const errors = validateContact({ name, phone, observations: notes });
    const error = errors.name ?? errors.phone ?? errors.observations;
    if (error) { setFormError(error); return; }
    setFormError("");
    const data = { date, time, guest_count: Number(guests), preference: preference === "automatic" ? { kind: "automatic" as const } : { kind: "specific" as const, table_id: Number(preference) }, name, phone, notes, expected_configuration_id: configuration.configurationId };
    const success = reservation ? await flow.save("edit", { ...data, expected_revision: reservation.revision }, reservation) : await flow.save("create", { ...data, origin });
    if (success) onClose();
  }
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="staff-form-title" onCancel={event => { if (locked) event.preventDefault(); else onClose(); }}>
    <div className={styles.dialogHeading}><h2 id="staff-form-title">{reservation ? "Modificar reserva" : "Reservar mesa"}</h2><button type="button" className={styles.secondary} disabled={locked} onClick={onClose} aria-label="Cerrar formulario">Cerrar</button></div>
    <p className={styles.muted}>{reservation ? "Los cambios se guardan juntos tras comprobar la disponibilidad." : "Para reservas por teléfono o en el restaurante. No hace falta una cuenta del cliente."}</p>
    <form onSubmit={event => { void submit(event); }}>
      <fieldset disabled={locked || wait > 0} className={styles.fields}>
        <label>Nombre<input autoFocus autoComplete="off" required maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Teléfono con prefijo internacional<input type="tel" autoComplete="off" required placeholder="+34 600 000 000" value={phone} onChange={event => setPhone(event.target.value)} /></label>
        <label>Comensales<input type="number" inputMode="numeric" min={configuration?.minGuests ?? 1} max={configuration?.maxGuests} required value={guests} onChange={event => { setGuests(event.target.value); setTime(""); }} /></label>
        <label>Fecha<input type="date" min={flow.getSnapshot().agenda?.today} max="9999-12-31" required value={date} onChange={event => { setDate(event.target.value); setTime(""); }} /></label>
        <label>Hora<select required value={time} onChange={event => setTime(event.target.value)} disabled={!validSlots || slotsLoading}><option value="">{slotsLoading ? "Consultando horas…" : "Selecciona una hora"}</option>{validSlots && slots.slots.map(slot => <option key={slot.time} value={slot.time} disabled={slot.status !== "available"}>{slot.time}{slot.status !== "available" ? " · No disponible" : ""}</option>)}</select></label>
        {!reservation && <label>Origen<select value={origin} onChange={event => setOrigin(event.target.value as typeof origin)}><option value="phone">Teléfono</option><option value="staff_manual">En el restaurante</option></select></label>}
        <details className={styles.details} open={reservation !== null || undefined}><summary>Mesa y observaciones (opcional)</summary><div className={styles.fields}>
          <label>Mesa<select value={preference} onChange={event => setPreference(event.target.value)}><option value="automatic">Asignación automática</option>{configuration?.tables.map(table => <option key={table.id} value={String(table.id)}>Mesa {table.number} · {table.zone === "terraza" ? "Terraza" : "Interior"}</option>)}</select></label>
          <label className={styles.wide}>Observaciones<textarea maxLength={500} rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </div></details>
      </fieldset>
      {configuration && <p className={styles.muted}>Hora del restaurante · {configuration.timeZone} · Visita de {configuration.durationMinutes} minutos. Disponibilidad comprobada al guardar.</p>}
      {(configurationError || slotsError) && <div role="alert" className={styles.notice}>{configurationError || slotsError} <button type="button" className={styles.secondary} disabled={locked || wait > 0} onClick={() => setReload(value => value + 1)}>Actualizar condiciones</button></div>}
      {formError && <p role="alert" className={styles.notice}>{formError}</p>}
      {flow.getSnapshot().error && <p role="alert" className={styles.notice}>{flow.getSnapshot().error}</p>}
      {flow.getSnapshot().submission === "uncertain" && <button type="button" className={styles.primary} disabled={wait > 0} onClick={() => { void flow.retry().then(success => { if (success) onClose(); }); }}>Repetir la misma operación</button>}
      <div className={styles.formActions}><button type="button" className={styles.secondary} disabled={locked} onClick={onClose}>Volver a la agenda</button><button type="submit" className={styles.primary} disabled={locked || wait > 0 || !selectedAvailable || slotsLoading || !configuration}>{locked ? "Guardando…" : reservation ? "Guardar cambios" : "Confirmar reserva"}</button></div>
    </form>
  </dialog>;
}
