/** Agenda táctil de personal: sesión privada, reservas reales e histórico autorizado. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useMatch } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, LogOut, Plus, Users } from "lucide-react";
import { useStaff } from "../../hooks/useStaff.ts";
import { staffFlow, managerFlow } from "../../services/staffFlow.ts";
import { addCalendarDays } from "../../utils/publicReservationDate.ts";
import type { StaffAction, StaffReservation } from "../../types/staff.type.ts";
import { StaffReservationForm } from "./StaffReservationForm.tsx";
import styles from "./StaffPanel.module.css";
import ManagerTools from "../account/ManagerTools.tsx";
import ManagerConfiguration from "../account/ManagerConfiguration.tsx";
import { managerConfigurationFlow } from "../../services/managerConfigurationFlow.ts";
import PhysicalFloor from "./PhysicalFloor.tsx";
import { occupancyFlow } from "../../services/occupancyFlow.ts";
import ReservationArrival from "./ReservationArrival.tsx";
import ManagerReviews from "../reviews/ManagerReviews.tsx";

const statuses = { confirmed: "Confirmada", arrived: "En el restaurante", completed: "Finalizada", cancelled: "Cancelada", no_show: "No se presentó" };
const origins = { online: "Web", phone: "Teléfono", staff_manual: "En el local" };
function StaffConfirmation({ action, reservation, unavailable, onClose, onConfirm }: { action: StaffAction; reservation: StaffReservation; unavailable: boolean; onClose: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  return <dialog ref={dialog} className={`${styles.dialog} ${styles.confirm}`} aria-labelledby="staff-confirm-title" onCancel={onClose}><h2 id="staff-confirm-title">{action === "cancel" ? "Cancelar reserva" : "Registrar ausencia"}</h2><p>{reservation.name} · {reservation.local_time} · {reservation.guest_count} comensales.</p><p className={styles.muted}>La reserva se conservará en el histórico.</p><div className={styles.formActions}><button autoFocus className={styles.secondary} onClick={onClose}>Volver</button><button className={styles.primary} disabled={unavailable} onClick={onConfirm}>Confirmar {action === "cancel" ? "cancelación" : "ausencia"}</button></div></dialog>;
}
function AbsenceCorrection({ reservation, unavailable, onClose }: { reservation: StaffReservation; unavailable: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="correction-title" onCancel={event => { if (unavailable) event.preventDefault(); else onClose(); }}><h2 id="correction-title">Corregir ausencia</h2><p>La corrección se conservará en el histórico y no reactivará las mesas.</p><label>Justificación<textarea maxLength={500} required value={reason} onChange={e => setReason(e.target.value)} disabled={unavailable} /></label><div className={styles.formActions}><button className={styles.secondary} disabled={unavailable} onClick={onClose}>Volver</button><button className={styles.primary} disabled={unavailable || !reason.trim()} onClick={() => { void managerFlow.save("correct-no-show", { expected_revision: reservation.revision, reason }, reservation).then(ok => { if (ok || managerFlow.hasPending()) onClose(); }); }}>Guardar corrección</button></div></dialog>;
}
function StaffPanel({ manager = false }: { manager?: boolean }) {
  const { state, flow, wait } = useStaff(manager ? managerFlow : staffFlow);
  const configurationActivation = useSyncExternalStore(managerConfigurationFlow.subscribe, managerConfigurationFlow.getSnapshot);
  const physical = useSyncExternalStore(occupancyFlow.subscribe, occupancyFlow.getSnapshot);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [form, setForm] = useState<{ reservation: StaffReservation | null } | null>(null);
  const [confirmation, setConfirmation] = useState<{ action: StaffAction; reservation: StaffReservation } | null>(null);
  const [correction, setCorrection] = useState<StaffReservation | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const formWasOpen = useRef(false);
  const locked = flow.hasPending();
  const configurationPending = manager && configurationActivation.intent !== null;
  const physicalPending = !manager && physical.pending;
  const unavailable = locked || wait > 0 || configurationPending || physicalPending;
  const agenda = state.agenda;
  const closeForm = () => setForm(null);
  useEffect(() => {
    const closed = formWasOpen.current && !form;
    formWasOpen.current = form !== null;
    // Espera al desmontaje del diálogo: mientras sea modal, el fondo es inert.
    if (!form && !confirmation && (closed || state.message)) heading.current?.focus();
  }, [form, confirmation, state.message]);
  const act = (reservation: StaffReservation, action: StaffAction, duration?: number) => {
    void flow.save(action, { expected_revision: reservation.revision, ...(duration === undefined ? {} : { duration_minutes: duration }) }, reservation);
  };
  const moveDay = (delta: number) => { const day = agenda && addCalendarDays(agenda.date, delta); if (day) flow.setDate(day); };
  async function login(event: FormEvent) { event.preventDefault(); await flow.login(username, password); setPassword(""); }
  const notice = <>{flow.hasUnresolved() && <div className={styles.notice}><p>Hay una operación pendiente de comprobar. Conservamos su solicitud original. Accede con la misma cuenta para recuperarla; si no puedes, consulta al encargado antes de registrarla de nuevo.</p><button className={styles.secondary} disabled={state.loading || state.submission === "submitting" || state.sessionStatus === "loading" || wait > 0} onClick={() => { void flow.loadSession(true); }}>Comprobar sesión</button></div>}{state.error && !form && <p role="alert" className={styles.notice}>{state.error}</p>}{wait > 0 && <p role="status" className={styles.notice}>Espera {wait} segundos antes de volver a consultar.</p>}{state.message && <p role="status" className={styles.success}>{state.message}</p>}{state.submission === "uncertain" && !form && <button className={styles.primary} disabled={wait > 0} onClick={() => { void flow.retry(); }}>Repetir la misma operación</button>}</>;
  return <div className={styles.page}>
    <header className={styles.header}><Link to="/" className={styles.brand}>ALFONSO <span>Personal</span></Link>{(state.session?.user || flow.hasUnresolved()) && <div className={styles.account}>{state.session?.user && <span>{state.session.user.name}<small>{state.session.user.can_view_history ? "Encargado" : "Acceso institucional"}</small></span>}<button className={styles.secondary} disabled={(!manager && physical.busy) || (manager && configurationActivation.busy) || state.submission === "submitting" || state.loading || state.sessionStatus === "loading" || wait > 0} onClick={() => { void flow.logout(); }}><LogOut aria-hidden size={20} /> {state.session?.authenticated ? "Salir" : "Cerrar sesión"}</button></div>}</header>
    <main className={styles.main}>
      {!state.session?.authenticated ? <section className={styles.login} aria-labelledby="staff-login-title"><CalendarDays size={32} color="var(--color-primary)" aria-hidden /><p className={styles.eyebrow}>Servicio del restaurante</p><h1 id="staff-login-title">{manager ? "Acceso del encargado" : "Acceso del personal"}</h1><p className={styles.muted}>{manager ? "Acceso personal privado. Se cierra automáticamente tras 15 minutos." : "El encargado autoriza esta tablet. Durante el servicio no es necesario identificarse individualmente."}</p>{notice}{physicalPending && <p className={styles.notice}>Hay una operación de ocupación pendiente. Autoriza de nuevo esta misma tablet para recuperarla.</p>}
        {state.sessionStatus === "idle" || state.sessionStatus === "loading" ? <p role="status">Preparando acceso…</p> : state.sessionStatus === "error" ? <button className={styles.primary} disabled={wait > 0} onClick={() => { void flow.loadSession(true); }}>Actualizar sesión</button> : <form onSubmit={event => { void login(event); }} className={styles.loginForm}><label>{manager ? "Correo del encargado" : "Usuario"}<input autoComplete="off" required value={username} onChange={event => setUsername(event.target.value)} /></label><label>Contraseña<input autoComplete="off" type="password" required value={password} onChange={event => setPassword(event.target.value)} /></label><button className={styles.primary} disabled={state.loading || wait > 0}>{state.loading ? "Accediendo…" : "Entrar"}</button></form>}
      </section> : <>
        {!manager && <PhysicalFloor disabled={locked || wait > 0 || form !== null || confirmation !== null} />}
        <div className={styles.titleRow}><div><p className={styles.eyebrow}>Organiza el servicio</p>{manager ? <h1 ref={heading} tabIndex={-1}>Agenda de reservas</h1> : <h2 ref={heading} tabIndex={-1}>Agenda de reservas</h2>}<p className={styles.muted}>Llegadas, mesas y clientes de un vistazo.</p></div><button className={styles.primary} disabled={unavailable || !agenda} onClick={() => setForm({ reservation: null })}><Plus size={24} aria-hidden />Reservar mesa</button></div>
        {notice}
        <section className={styles.toolbar} aria-label="Fecha de la agenda"><div className={styles.dateControls}><button className={styles.iconButton} aria-label="Día anterior" disabled={unavailable || !agenda || (!state.session.user?.can_view_history && agenda.date <= agenda.today) || agenda.date === "0001-01-01"} onClick={() => moveDay(-1)}><ChevronLeft aria-hidden /></button><label>Fecha de la agenda<input type="date" min={state.session.user?.can_view_history ? "0001-01-01" : agenda?.today} max="9999-12-31" value={agenda?.date ?? state.date ?? ""} disabled={unavailable} onChange={event => { if (event.target.value) flow.setDate(event.target.value); }} /></label><button className={styles.iconButton} aria-label="Día siguiente" disabled={unavailable || !agenda || agenda.date === "9999-12-31"} onClick={() => moveDay(1)}><ChevronRight aria-hidden /></button><button className={styles.secondary} disabled={unavailable || !agenda || agenda.date === agenda.today} onClick={() => { if (agenda) flow.setDate(agenda.today); }}>Hoy</button></div><div className={styles.refresh}><span aria-live="polite">{state.loading ? "Actualizando…" : state.error ? "Actualización pendiente" : "Actualización automática"}</span><button className={styles.secondary} disabled={unavailable || state.loading} onClick={() => { void flow.refresh(); }}>Actualizar</button></div></section>
        {agenda && <><div className={styles.stats}><span><CalendarDays size={20} aria-hidden /><strong>{agenda.reservations.length}</strong> reservas</span><span><Users size={20} aria-hidden /><strong>{agenda.reservations.filter(r => r.status === "confirmed" || r.status === "arrived").reduce((sum, r) => sum + r.guest_count, 0)}</strong> comensales esperados</span><span>Hora local · {agenda.time_zone}</span></div>
          <div className={styles.agenda} aria-label="Reservas del día">{agenda.reservations.length === 0 ? <div className={styles.empty}><CalendarDays size={40} aria-hidden /><h2>Sin reservas para este día</h2><p className={styles.muted}>Las nuevas reservas aparecerán aquí automáticamente.</p></div> : agenda.reservations.map(reservation => <article className={styles.card} key={reservation.id} aria-labelledby={`booking-${reservation.id}`}>
            <div className={styles.cardMain}><time className={styles.time} dateTime={reservation.starts_at}>{reservation.local_time}</time><div className={styles.contact}><h2 id={`booking-${reservation.id}`}>{reservation.name}</h2><a href={`tel:${reservation.phone.replace(/[\s().-]/g, "")}`}>{reservation.phone}</a><span className={styles.muted}>{origins[reservation.origin]}{reservation.created_by ? ` · ${reservation.created_by.name}` : ""}{reservation.customer_registered ? " · Cliente registrado" : ""}</span></div><div className={styles.assignment}><strong>{reservation.guest_count} comensales</strong><span>{reservation.tables.length === 1 ? "Mesa" : "Mesas"} {reservation.tables.map(t => t.number).join(", ")}</span><span className={styles.muted}>{reservation.zone === "terraza" ? "Terraza" : "Interior"}</span></div><span className={styles.status} data-status={reservation.status}>{statuses[reservation.status]}</span></div>
            {reservation.notes && <p className={styles.notes}><strong>Observaciones:</strong> {reservation.notes}</p>}
            {manager && reservation.status === "no_show" && <button className={styles.secondary} disabled={unavailable} onClick={() => setCorrection(reservation)}>Corregir ausencia</button>}
            {(reservation.status === "confirmed" || reservation.status === "arrived") && <div className={styles.cardActions}>
              {reservation.status === "confirmed" ? <><ReservationArrival disabled={unavailable} buttonClassName={styles.primary} onArrive={duration => act(reservation, "arrive", duration)} /><button className={styles.secondary} disabled={unavailable} onClick={() => setForm({ reservation })}>Modificar</button><button className={styles.secondary} disabled={unavailable || Date.parse(agenda.calculated_at) < Date.parse(reservation.starts_at)} onClick={() => setConfirmation({ reservation, action: "no-show" })}>No se presentó</button><button className={styles.secondary} disabled={unavailable} onClick={() => setConfirmation({ reservation, action: "cancel" })}>Cancelar</button></> : <button className={styles.primary} disabled={unavailable} onClick={() => act(reservation, "complete")}>Finalizar visita</button>}
            </div>}
          </article>)}</div></>}
        {!agenda && !state.loading && !state.error && <p role="status">Cargando agenda…</p>}
      </>}
      {manager && state.session?.authenticated && <ManagerTools disabled={unavailable} />}
      {manager && state.session?.user?.can_manage_configuration && <ManagerConfiguration disabled={locked || wait > 0 || form !== null || confirmation !== null || correction !== null} />}
      {manager && state.session?.user?.can_manage_reviews && <ManagerReviews disabled={unavailable || form !== null || confirmation !== null || correction !== null} />}
    </main>
    {manager && state.session?.authenticated && correction && <AbsenceCorrection reservation={correction} unavailable={unavailable} onClose={() => setCorrection(null)} />}
    {state.session?.authenticated && form && <StaffReservationForm flow={flow} day={agenda?.date ?? state.date ?? ""} reservation={form.reservation} locked={locked} wait={wait} onClose={closeForm} />}
    {state.session?.authenticated && confirmation && <StaffConfirmation {...confirmation} unavailable={unavailable} onClose={() => setConfirmation(null)} onConfirm={() => { act(confirmation.reservation, confirmation.action); setConfirmation(null); }} />}
  </div>;
}

export default function StaffPage({ manager = false }: { manager?: boolean }) {
  const flow = manager ? managerFlow : staffFlow;
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  // Desmonta formularios y datos locales al salir o cambiar de identidad.
  return <StaffPanel key={state.session?.user?.id ?? "login"} manager={manager} />;
}

/** Conserva el bloqueo del intento aunque se navegue hacia la reserva pública. */
export function StaffOperationGuard({ children }: { children: ReactNode }) {
  const reservationPending = useSyncExternalStore(staffFlow.subscribe, staffFlow.hasUnresolved);
  const physicalPending = useSyncExternalStore(occupancyFlow.subscribe, occupancyFlow.hasPending);
  const pending = reservationPending || physicalPending;
  const personal = useMatch("/personal");
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  if (pending && !personal) return <div className={styles.page}><main className={styles.main}>
    <h1>Operación de personal pendiente</h1>
    <p className={styles.notice}>La operación puede haberse guardado. Comprueba su resultado con la misma cuenta o consulta al encargado antes de registrar una reserva u ocupación equivalente. No cierres ni recargues esta página.</p>
    <Link className={styles.secondary} to="/personal">Comprobar operación pendiente</Link>
  </main></div>;
  return children;
}
