import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { managerFlow } from "../../services/staffFlow.ts";
import { configurationError, managerConfigurationFlow as flow } from "../../services/managerConfigurationFlow.ts";
import { changeLabel, formatRules, listRuleLabels, nestedRules, parseRules, settingLabels } from "../../services/configurationForms.ts";
import type { ListRule, RuleText } from "../../services/configurationForms.ts";
import type { ConfigurationChange, ConfigurationHistory, ConfigurationState, ConfigurationValidation, ConfigurationVersion, ManagerConfiguration, ReservationSettings } from "../../types/manager-configuration.type.ts";
import { ReservationAPIError } from "../../services/api.ts";
import ReservationTablePlan from "../../components/reservations/ReservationTablePlan.tsx";
import { freeTablePosition, tableLayoutConflicts } from "../../services/configurationLayout.ts";
import styles from "./ManagerConfiguration.module.css";

const conflictLabels: Record<string, string> = {
  OCCUPANCY_INCOMPATIBLE: "Una ocupación física activa necesita esas mesas, zonas o capacidades.",
  TABLE_REMOVED: "Una reserva utiliza una mesa retirada del inventario.", ASSIGNMENT_INCOMPATIBLE: "Las mesas, zonas o capacidades no admiten una asignación existente.",
  SCHEDULE_INCOMPATIBLE: "El horario, las franjas o la zona horaria no admiten una reserva existente.",
  INSUFFICIENT_CHAIRS: "El aforo propuesto no admite las reservas simultáneas.", SLOT_FULL: "Se supera el límite propuesto de llegadas por franja.",
  TABLE_POSITION_INVALID: "La posición de la mesa no es válida.", TABLE_OUTSIDE_ZONE: "La mesa y sus sillas deben quedar dentro de su zona.",
  TABLE_NOT_VISIBLE: "La mesa queda recortada en el plano.", TABLE_OVERLAP: "Las mesas o sus sillas se solapan.",
};
const displayValue = (value: unknown) => value === null ? "Sin mesa" : typeof value === "boolean" ? value ? "Sí" : "No" : typeof value === "object" ? JSON.stringify(value) : String(value);
const displayDate = (value: string) => new Date(value).toLocaleString("es-ES");
function Changes({ changes }: { changes: ConfigurationChange[] }) {
  return changes.length ? <ul className={styles.changes}>{changes.map(change => <li key={change.path}><strong>{changeLabel(change.path)}</strong><span>Anterior: {displayValue(change.before)}</span><span>Propuesto: {displayValue(change.after)}</span></li>)}</ul> : <p>No hay diferencias con la versión de origen.</p>;
}
function ActivationDialog({ version, busy, onClose, onConfirm }: { version: ConfigurationVersion; busy: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="configuration-confirm-title" onCancel={event => { if (busy) event.preventDefault(); else onClose(); }}>
    <h2 id="configuration-confirm-title">Confirmar activación de la versión {version.version}</h2><p>El sistema comprobará de nuevo las reservas antes de activar. El motivo, el autor y los cambios quedarán en el histórico.</p>
    <details><summary>Revisar los {version.changes.length} cambios</summary><Changes changes={version.changes} /></details>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); if (confirmed && reason.trim()) onConfirm(reason); }}><label>Motivo de la activación<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /></label>
      <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />He revisado los cambios y confirmo su activación.</label>
      <div className={styles.actions}><button type="button" autoFocus onClick={onClose} disabled={busy}>Volver</button><button type="submit" disabled={busy || !confirmed || !reason.trim()}>Confirmar y activar</button></div>
    </form>
  </dialog>;
}

export default function ManagerConfiguration({ disabled }: { disabled: boolean }) {
  const activation = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const session = useSyncExternalStore(managerFlow.subscribe, managerFlow.getSnapshot).session;
  const [state, setState] = useState<ConfigurationState | null>(null), [editor, setEditor] = useState<ManagerConfiguration | null>(null);
  const [rules, setRules] = useState<RuleText | null>(null), [dirty, setDirty] = useState(false), [tab, setTab] = useState<"general" | "advanced">("general");
  const [tableZone, setTableZone] = useState<"terraza" | "interior">("terraza");
  const [draft, setDraft] = useState<ConfigurationVersion | null>(null), [validation, setValidation] = useState<ConfigurationValidation | null>(null);
  const [history, setHistory] = useState<ConfigurationHistory | null>(null), [selected, setSelected] = useState<ConfigurationVersion | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false);
  const [stale, setStale] = useState(false);
  const pending = activation.intent !== null, locked = busy || disabled || pending;
  const actorId = session?.user?.id;
  const canRecover = actorId === activation.intent?.actorId;
  const layoutConflicts = state && editor ? tableLayoutConflicts(editor.tables, state.table_plan) : [];
  const lastResult = useRef(activation.result ?? activation.obsolete);
  useEffect(() => flow.subscribe(() => { const snapshot = flow.getSnapshot(), result = snapshot.result ?? snapshot.obsolete; if (result && lastResult.current !== result) { lastResult.current = result; setConfirm(false); setDraft(null); setValidation(null); setState(null); setEditor(null); setRules(null); setHistory(null); setSelected(null); setDirty(false); } }), []);
  function failure(e: unknown) {
    setError(configurationError(e));
    if (e instanceof ReservationAPIError && e.code === "CONFIGURATION_CHANGED") { setStale(true); setValidation(null); }
    if (e instanceof ReservationAPIError && e.status === 403) managerFlow.reportError(e);
  }
  async function load() {
    if (locked) return; setBusy(true); setError("");
    try { const result = await flow.api.state(); flow.clearResult(); setState(result); setEditor(structuredClone(result.active.configuration)); setRules(formatRules(result.active.configuration.assignment)); setDraft(null); setValidation(null); setDirty(false); setStale(false); setConfirm(false); setSelected(null); }
    catch (e) { failure(e); }
    finally { setBusy(false); }
  }
  async function loadHistory(page = 1) {
    if (locked) return; setBusy(true); setError("");
    try { setHistory(await flow.api.history(page)); } catch (e) { failure(e); } finally { setBusy(false); }
  }
  function edited(next: ManagerConfiguration) { setEditor(next); setDirty(true); setDraft(null); setValidation(null); setConfirm(false); setError(""); }
  function setting(key: keyof ReservationSettings, value: string | number | boolean) { if (editor) edited({ ...editor, reservation: { ...editor.reservation, [key]: value } }); }
  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (locked || stale || !editor || !rules || !state || !session) return;
    let configuration: ManagerConfiguration;
    try { configuration = { ...editor, assignment: parseRules(rules, editor.assignment) }; }
    catch (e) { setError(e instanceof Error ? e.message : "Revisa las reglas de asignación."); return; }
    setBusy(true); setError("");
    try { const result = await flow.api.prepare(configuration, state.active.id, session.csrf_token); flow.clearResult(); setDraft(result); setValidation(null); setDirty(false); setHistory(null); }
    catch (e) { failure(e); } finally { setBusy(false); }
  }
  async function validate() {
    if (locked || stale || !draft || !state || !session) return; setBusy(true); setError(""); setValidation(null);
    try { const result = await flow.api.validate(draft.id, state.active.id, session.csrf_token); if (result.version_id !== draft.id || result.active_version_id !== state.active.id) throw new ReservationAPIError("protocol"); setValidation(result); }
    catch (e) { failure(e); } finally { setBusy(false); }
  }
  function resume(version: ConfigurationVersion) {
    if (!state || version.status !== "draft" || version.base_configuration_id !== state.active.id) return;
    setEditor(structuredClone(version.configuration)); setRules(formatRules(version.configuration.assignment)); setDraft(version); setValidation(null); setDirty(false); setSelected(null); setStale(false); setError("");
  }
  function addTable() {
    if (!editor || !state) return;
    const position = freeTablePosition(editor.tables, tableZone, state.table_plan);
    if (!position) { setError(`No hay una posición libre en ${tableZone === "terraza" ? "la terraza" : "el interior"}. Recoloca o retira una mesa de la propuesta antes de añadir otra.`); return; }
    const id = Math.max(0, ...state.table_identities.map(t => t.engine_id), ...editor.tables.map(t => t.id)) + 1;
    const number = Math.max(0, ...state.table_identities.map(t => t.number), ...editor.tables.map(t => t.number)) + 1;
    edited({ ...editor, tables: [...editor.tables, { id, number, zone: tableZone, normal_chair_count: 2, ...position }] });
  }
  function restoreTable(identity: { engine_id: number; number: number }) {
    if (!editor || !state) return;
    const position = freeTablePosition(editor.tables, tableZone, state.table_plan);
    if (!position) { setError(`No hay una posición libre en ${tableZone === "terraza" ? "la terraza" : "el interior"} para recuperar la mesa. Revisa la distribución propuesta.`); return; }
    edited({ ...editor, tables: [...editor.tables, { id: identity.engine_id, number: identity.number, zone: tableZone, normal_chair_count: 2, ...position }] });
  }
  return <section className={styles.panel} aria-labelledby="manager-configuration-title">
    <div className={styles.title}><div><p className={styles.eyebrow}>Gestión del restaurante</p><h2 id="manager-configuration-title">Configuración del restaurante</h2><p>Un horario común para todos los días. Las reservas existentes conservan sus condiciones.</p></div><button disabled={locked} onClick={() => { void load(); }}>{state ? "Recargar configuración activa" : "Consultar configuración"}</button></div>
    {error && <p className={styles.notice} role="alert">{error}</p>}
    {busy && <p role="status">Consultando configuración…</p>}
    {activation.error && <p className={styles.notice} role="alert">{activation.error}</p>}
    {pending && <div className={styles.notice} role="status"><p>{activation.busy ? "Comprobando activación…" : "La activación puede haberse guardado. Comprueba el resultado de la misma versión antes de continuar."}</p>{!canRecover ? <p>Accede con la misma cuenta de encargado que inició la activación.</p> : <div className={styles.actions}><button disabled={activation.busy || disabled} onClick={() => { if (actorId) void flow.check(actorId); }}>Comprobar activación</button>{activation.uncertain && <button disabled={activation.busy || disabled} onClick={() => { if (actorId && session) void flow.retry(actorId, session.csrf_token); }}>Repetir la misma activación</button>}</div>}</div>}
    {activation.result && !pending && <p role="status" className={styles.notice}>Versión {activation.result.version} activada el {displayDate(activation.result.activated_at!)} por {activation.result.activated_by?.name ?? "Sistema"}. Motivo: {activation.result.activation_reason}. Consulta la configuración activa para continuar.</p>}
    {activation.obsolete && !pending && <p role="status" className={styles.notice}>La versión {activation.obsolete.version} nunca se activó y su origen ha quedado obsoleto. El intento está resuelto; su borrador se conserva en el histórico. Consulta la configuración activa para continuar.</p>}
    {state && editor && rules && <>
      <article className={styles.active}><h3>Configuración activa · versión {state.active.version}</h3><p>Todos los días · {state.active.configuration.reservation.opening_time}–{state.active.configuration.reservation.closing_time} · {state.active.configuration.reservation.time_zone}</p><p>Duración: {state.active.configuration.reservation.duration_minutes} min · Aforo: {state.active.configuration.reservation.total_chairs} sillas · {state.active.configuration.tables.length} mesas</p><p>Activada por {state.active.activated_by?.name ?? "Sistema"}{state.active.activated_at && ` · ${displayDate(state.active.activated_at)}`}</p><details><summary>Ver todos los valores activos</summary><dl>{Object.entries(state.active.configuration.reservation).map(([key, value]) => <div key={key}><dt>{settingLabels[key]}</dt><dd>{displayValue(value)}</dd></div>)}</dl></details></article>
      {stale && <p role="alert" className={styles.notice}>El borrador parte de una versión obsoleta. Recarga la configuración activa para preparar una nueva propuesta.</p>}
      {dirty && <p role="status" className={styles.notice}>Hay cambios sin preparar. Prepara la versión para revisar sus diferencias y validarla.</p>}
      <div className={styles.actions} role="group" aria-label="Secciones de configuración"><button aria-pressed={tab === "general"} onClick={() => setTab("general")}>Configuración general</button><button aria-pressed={tab === "advanced"} onClick={() => setTab("advanced")}>Configuración avanzada</button></div>
      <section className={styles.preview} aria-label="Distribución propuesta"><h3>Previsualización de la configuración propuesta</h3><p className={styles.hint}>Las posiciones se modifican en los formularios de configuración avanzada. El plano comprueba mesas, sillas, zonas y recortes de móvil y escritorio.</p>
        <ReservationTablePlan preview viewports={state.table_plan.viewports} tables={editor.tables.map(t => ({ ...t, normalChairCount: t.normal_chair_count, available: true }))} selectedTableId={null} onSelect={() => {}} invalidTableIds={layoutConflicts.flatMap(c => [c.table_id, c.other_table_id].filter((id): id is number => id !== undefined))} />
        {layoutConflicts.length > 0 && <div className={styles.notice} role="alert"><p>Corrige la distribución antes de activar.</p><ul>{layoutConflicts.map((conflict, i) => <li key={i}>ID {conflict.table_id}{conflict.other_table_id && ` e ID ${conflict.other_table_id}`}: {conflictLabels[conflict.rule]}{conflict.viewport && ` (${conflict.viewport === "mobile" ? "móvil" : "escritorio"})`}</li>)}</ul></div>}
      </section>
      <form className={styles.form} onSubmit={event => { void prepare(event); }}>
        <fieldset disabled={locked || stale} hidden={tab !== "general"}><legend>Horarios y reservas</legend><p className={styles.hint}>El mismo horario se aplica de lunes a domingo.</p><div className={styles.grid}>
          {(["opening_time", "first_reservation_time", "latest_start_time", "closing_time"] as const).map(key => <label key={key}>{settingLabels[key]}<input type="time" required value={editor.reservation[key]} onChange={event => setting(key, event.target.value)} /></label>)}
          {(["duration_minutes", "minimum_advance_minutes", "slot_minutes", "max_reservations_per_slot", "max_guests", "total_chairs"] as const).map(key => <label key={key}>{settingLabels[key]}<input type="number" min={key === "minimum_advance_minutes" ? 0 : 1} max={2147483647} step="1" required value={editor.reservation[key]} onChange={event => setting(key, Number(event.target.value))} /></label>)}
        </div></fieldset>
        <fieldset disabled={locked || stale} hidden={tab !== "advanced"}><legend>Inventario y reglas de asignación</legend>
          <label>Zona horaria<input required maxLength={100} value={editor.reservation.time_zone} onChange={event => setting("time_zone", event.target.value)} /></label>
          <label className={styles.check}><input type="checkbox" checked={editor.reservation.allow_indoor_head_seats_as_last_resort} onChange={event => setting("allow_indoor_head_seats_as_last_resort", event.target.checked)} />{settingLabels.allow_indoor_head_seats_as_last_resort}</label>
          <h3>Mesas y zonas</h3><p className={styles.hint}>Los identificadores y números existentes se conservan. Retirar una mesa afecta a la propuesta; el histórico permanece. Ajusta también las referencias de las reglas si cambias el inventario o la zona.</p>
          <div className={styles.tables}>{editor.tables.map((table, index) => <fieldset className={styles.table} key={table.id}><legend>Mesa {table.number} · ID {table.id}</legend><div className={styles.grid}>
            <label>Número de mesa<input type="number" min="1" max={2147483647} required readOnly={state.table_identities.some(t => t.engine_id === table.id)} value={table.number} onChange={event => edited({ ...editor, tables: editor.tables.map((t, i) => i === index ? { ...t, number: Number(event.target.value) } : t) })} /></label>
            <label>Zona<select value={table.zone} onChange={event => edited({ ...editor, tables: editor.tables.map((t, i) => i === index ? { ...t, zone: event.target.value as "terraza" | "interior" } : t) })}><option value="terraza">Terraza</option><option value="interior">Interior</option></select></label>
            <label>Sillas ordinarias<input type="number" min="1" max={2147483647} required value={table.normal_chair_count} onChange={event => edited({ ...editor, tables: editor.tables.map((t, i) => i === index ? { ...t, normal_chair_count: Number(event.target.value) } : t) })} /></label>
            {(["x", "y"] as const).map(key => <label key={key}>Posición {key === "x" ? "horizontal" : "vertical"} en el plano<input type="number" step="any" required value={table[key]} onChange={event => edited({ ...editor, tables: editor.tables.map((t, i) => i === index ? { ...t, [key]: Number(event.target.value) } : t) })} /></label>)}
          </div><button type="button" onClick={() => edited({ ...editor, tables: editor.tables.filter(t => t.id !== table.id) })}>Retirar mesa {table.number}</button></fieldset>)}</div>
          <label>Zona para añadir o recuperar mesas<select value={tableZone} onChange={event => setTableZone(event.target.value as "terraza" | "interior")}><option value="terraza">Terraza</option><option value="interior">Interior</option></select></label>
          <button type="button" onClick={addTable}>Añadir mesa</button>
          {state.table_identities.some(t => !editor.tables.some(table => table.id === t.engine_id)) && <label>Recuperar una mesa del inventario histórico<select value="" onChange={event => { const identity = state.table_identities.find(t => t.engine_id === Number(event.target.value)); if (identity) restoreTable(identity); }}><option value="">Selecciona una mesa</option>{state.table_identities.filter(t => !editor.tables.some(table => table.id === t.engine_id)).map(t => <option key={t.engine_id} value={t.engine_id}>Mesa {t.number} · ID {t.engine_id}</option>)}</select></label>}
          <h3>Capacidades</h3><div className={styles.grid}>{(["seats_per_table", "single_table_capacity", "single_table_head_seats", "group_head_seats"] as const).map(key => <label key={key}>{settingLabels[key]}<input type="number" min={key.includes("head_seats") ? 0 : 1} max={2147483647} step="1" required value={editor.assignment[key]} onChange={event => edited({ ...editor, assignment: { ...editor.assignment, [key]: Number(event.target.value) } })} /></label>)}</div>
          <h3>Prioridades y combinaciones</h3><p className={styles.hint}>Usa los ID de las mesas. El servidor comprueba referencias, capacidades y compatibilidad.</p><div className={styles.grid}>{(Object.keys(listRuleLabels) as ListRule[]).map(key => <label key={key}>{listRuleLabels[key]}<span className={styles.hint}>{key === "terrace_eight_person_preferences" ? "Una línea por origen: ID: ID, ID, ID" : nestedRules.has(key) ? "Una combinación por línea; ID separados por comas" : "ID separados por comas, en orden"}</span><textarea rows={nestedRules.has(key) || key === "terrace_eight_person_preferences" ? 5 : 2} value={rules[key]} onChange={event => { setRules({ ...rules, [key]: event.target.value }); edited(editor); }} /></label>)}</div>
        </fieldset>
        <div className={styles.actions}><button type="submit" disabled={locked || stale || (!dirty && !!draft)}>Preparar cambios</button></div>
      </form>
      {draft && <article className={styles.draft} aria-label="Cambios pendientes"><h3>Cambios pendientes · versión {draft.version}</h3><p>Versión de origen: {state.active.version} · Preparada por {draft.created_by?.name ?? "Sistema"}</p><Changes changes={draft.changes} /><div className={styles.actions}><button disabled={locked || stale} onClick={() => { void validate(); }}>Validar compatibilidad</button><button disabled={locked || stale || layoutConflicts.length > 0 || !validation?.compatible || !draft.changes.length} onClick={() => setConfirm(true)}>Activar cambios</button></div>
        {validation && <div role="status"><p>{validation.compatible ? "Compatible con las reservas existentes y con la distribución de mesas." : "Hay conflictos que impiden activar la configuración."} Comprobación: {displayDate(validation.checked_at)}.</p>{validation.conflicts.length > 0 && <ul className={styles.conflicts}>{validation.conflicts.map((conflict, i) => <li key={i}><strong>{conflictLabels[conflict.rule] ?? conflict.rule}</strong>{conflict.table_id && <span>ID de mesa: {conflict.table_id}{conflict.other_table_id && ` · Otra mesa: ${conflict.other_table_id}`}{conflict.viewport && ` · ${conflict.viewport === "mobile" ? "Móvil" : "Escritorio"}`}</span>}{conflict.reservation && <span>Reserva: {conflict.reservation}</span>}{conflict.date && <span>Fecha: {conflict.date}{conflict.minute !== undefined && ` · ${String(Math.floor(conflict.minute / 60)).padStart(2, "0")}:${String(conflict.minute % 60).padStart(2, "0")}`}</span>}</li>)}</ul>}</div>}
      </article>}
    </>}
    <div className={styles.actions}><button disabled={locked} onClick={() => { void loadHistory(); }}>Consultar histórico de configuración</button></div>
    {history && <section aria-label="Histórico de configuración"><h3>Histórico de configuración</h3><div className={styles.history}>{history.versions.map(version => <article key={version.id}><h4>Versión {version.version} · {version.status === "active" ? "Activa" : version.status === "draft" ? "Pendiente" : "Sustituida"}</h4><p>Preparada: {displayDate(version.created_at)} · {version.created_by?.name ?? "Sistema"}</p>{version.activated_at && <p>Activada: {displayDate(version.activated_at)} · {version.activated_by?.name ?? "Sistema"}</p>}{version.activation_reason && <p>Motivo: {version.activation_reason}</p>}<button disabled={locked} onClick={() => setSelected(selected?.id === version.id ? null : version)}>Ver cambios de la versión {version.version}</button>{version.status === "draft" && state && <button disabled={locked || version.base_configuration_id !== state.active.id} onClick={() => resume(version)}>Recuperar borrador {version.version}</button>}</article>)}</div><div className={styles.actions}><button disabled={locked || history.page === 1} onClick={() => { void loadHistory(history.page - 1); }}>Versiones anteriores</button><span>Página {history.page}</span><button disabled={locked || !history.has_more} onClick={() => { void loadHistory(history.page + 1); }}>Más versiones</button></div></section>}
    {selected && <article className={styles.draft}><h3>Cambios de la versión {selected.version}</h3><Changes changes={selected.changes} /></article>}
    {confirm && draft && state && session && !disabled && !pending && layoutConflicts.length === 0 && <ActivationDialog version={draft} busy={activation.busy} onClose={() => setConfirm(false)} onConfirm={reason => { setConfirm(false); void flow.activate(draft.id, state.active.id, reason, session.user!.id, session.csrf_token).then(() => { const outcome = flow.getSnapshot(); if (outcome.error && !outcome.intent) { setValidation(null); if (outcome.error.includes("ha cambiado")) setStale(true); } }); }} />}
  </section>;
}
