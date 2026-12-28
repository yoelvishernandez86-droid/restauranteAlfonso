/** Formulario rápido: disponibilidad remota, contacto mínimo y detalles opcionales. */
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { StaffFlow } from "../../services/staffFlow.ts";
import { staffError } from "../../services/staffFlow.ts";
import { ReservationAPIError } from "../../services/api.ts";
import type { PublicConfiguration, SlotsDTO } from "../../types/reservation-api.type.ts";
import type { StaffReservation } from "../../types/staff.type.ts";
import type { TablesAvailability } from "../../types/reservation-api.type.ts";
import type { TablePreference } from "../../types/reservation.type.ts";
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
  const [tableSnapshot, setTableSnapshot] = useState<{ key: string; data: TablesAvailability } | null>(null);
  const [tablesError, setTablesError] = useState("");
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tableRefresh, setTableRefresh] = useState(0);
  const submitting = flow.getSnapshot().submission === "submitting";
  const close = () => {
    if (submitting) return;
    if (flow.hasUnresolved()) flow.hidePrivateData();
    onClose();
  };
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
  const tableKey = JSON.stringify([configuration?.configurationId, date, time, guests, preference, reservation?.id]);
  const currentTables = tableSnapshot?.key === tableKey ? tableSnapshot.data : null;
  const assignmentAvailable = currentTables?.requestedAssignment !== null && currentTables?.requestedAssignment !== undefined;
  useEffect(() => {
    if (!configuration || !selectedAvailable || locked || wait) return;
    let active = true;
    const controller = new AbortController();
    const requested: TablePreference = preference === "automatic" ? { kind: "automatic" } : { kind: "specific", tableId: Number(preference) };
    const timer = window.setTimeout(() => {
      setTablesLoading(true); setTablesError("");
      flow.api.tables(date, time, Number(guests), requested, reservation?.id, controller.signal).then(result => {
        if (!active) return;
        if (result.configurationId !== configuration.configurationId || result.tables.length !== configuration.tables.length || result.tables.some(table => !configuration.tables.some(original => original.id === table.id && original.number === table.number && original.zone === table.zone))) {
          setTableSnapshot(null); setTablesError("La configuración de mesas ha cambiado. Actualiza las condiciones antes de guardar."); return;
        }
        setTableSnapshot({ key: tableKey, data: result });
        if (!result.requestedAssignment) setTablesError("La selección ya no está disponible. Revisa las mesas o la asignación automática.");
      }).catch(error => {
        if (active && !controller.signal.aborted) { const failure = error instanceof ReservationAPIError ? error : new ReservationAPIError("protocol"); setTableSnapshot(null); setTablesError(staffError(failure)); flow.reportError(failure); }
      }).finally(() => { if (active) setTablesLoading(false); });
    }, 200);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [flow, configuration, selectedAvailable, date, time, guests, preference, reservation?.id, tableKey, locked, wait, tableRefresh]);
  useEffect(() => {
    if (!selectedAvailable || locked || wait) return;
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) setTableRefresh(value => value + 1); };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); };
  }, [selectedAvailable, locked, wait]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || wait || !configuration || !selectedAvailable || slotsLoading || !assignmentAvailable || tablesLoading) return;
    const errors = validateContact({ name, phone, observations: notes });
    const error = errors.name ?? errors.phone ?? errors.observations;
    if (error) { setFormError(error); return; }
    setFormError("");
    const data = { date, time, guest_count: Number(guests), preference: preference === "automatic" ? { kind: "automatic" as const } : { kind: "specific" as const, table_id: Number(preference) }, name, phone, notes, expected_configuration_id: configuration.configurationId };
    const success = reservation ? await flow.save("edit", { ...data, expected_revision: reservation.revision }, reservation, configuration) : await flow.save("create", { ...data, origin }, undefined, configuration);
    if (success) onClose();
  }
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="staff-form-title" onCancel={event => { event.preventDefault(); close(); }}>
    <div className={styles.dialogHeading}><h2 id="staff-form-title">{reservation ? "Modificar reserva" : "Reservar mesa"}</h2><button type="button" className={styles.secondary} disabled={submitting} onClick={close} aria-label="Cerrar formulario">Cerrar</button></div>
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
          <label>Mesa<select value={preference} disabled={!currentTables || tablesLoading} onChange={event => setPreference(event.target.value)}><option value="automatic" disabled={!currentTables?.automaticAssignment}>Asignación automática</option>{configuration?.tables.map(table => { const available = currentTables?.tables.find(row => row.id === table.id)?.available ?? false; return <option key={table.id} value={String(table.id)} disabled={!available}>Mesa {table.number} · {table.zone === "terraza" ? "Terraza" : "Interior"} · {available ? "Disponible" : "No disponible"}</option>; })}</select></label>
          <p role="status" className={styles.muted}>{!time ? "Selecciona una hora para consultar las mesas." : tablesLoading || !currentTables ? "Consultando mesas…" : "Disponibilidad actualizada automáticamente."}</p>
          <label className={styles.wide}>Observaciones<textarea maxLength={500} rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </div></details>
      </fieldset>
      {configuration && <p className={styles.muted}>Hora del restaurante · {configuration.timeZone} · Visita de {configuration.durationMinutes} minutos. Disponibilidad comprobada al guardar.</p>}
      {(configurationError || slotsError || tablesError) && <div role="alert" className={styles.notice}>{configurationError || slotsError || tablesError} <button type="button" className={styles.secondary} disabled={locked || wait > 0} onClick={() => { setReload(value => value + 1); setTableRefresh(value => value + 1); }}>Actualizar condiciones</button></div>}
      {formError && <p role="alert" className={styles.notice}>{formError}</p>}
      {flow.getSnapshot().error && <p role="alert" className={styles.notice}>{flow.getSnapshot().error}</p>}
      {flow.hasUnresolved() && !submitting && <p className={styles.notice}>Puedes cerrar el formulario para retirar los datos privados y comprobar la sesión. La solicitud seguirá pendiente. Consulta al encargado antes de registrar una operación equivalente.</p>}
      {flow.getSnapshot().submission === "uncertain" && <button type="button" className={styles.primary} disabled={wait > 0} onClick={() => { void flow.retry().then(success => { if (success) onClose(); }); }}>Repetir la misma operación</button>}
      <div className={styles.formActions}><button type="button" className={styles.secondary} disabled={submitting} onClick={close}>{flow.hasUnresolved() ? "Retirar datos privados" : "Volver a la agenda"}</button><button type="submit" className={styles.primary} disabled={locked || wait > 0 || !selectedAvailable || slotsLoading || !configuration || !assignmentAvailable || tablesLoading}>{submitting ? "Guardando…" : reservation ? "Guardar cambios" : "Confirmar reserva"}</button></div>
    </form>
  </dialog>;
}
