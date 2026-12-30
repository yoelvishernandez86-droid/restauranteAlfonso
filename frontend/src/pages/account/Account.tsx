import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAccount } from "../../hooks/useAccount.ts";
import { accountFlow } from "../../services/accountFlow.ts";
import type { CustomerProfile, CustomerReservation } from "../../services/account-api.ts";
import ReservationEditor from "./ReservationEditor.tsx";
import styles from "./Account.module.css";

function Field({ name, label, type = "text", autoComplete, value }: { name: string; label: string; type?: string; autoComplete?: string; value?: string }) {
  return <label>{label}<input name={name} type={type} autoComplete={autoComplete} defaultValue={value} required maxLength={type === "password" ? 1024 : name === "mobile" ? 24 : type === "email" ? 254 : 80} /></label>;
}
function ActionForm({ action, children, label, disabled, extra = {} }: { action: string; children?: ReactNode; label: string; disabled: boolean; extra?: object }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    const values = { ...Object.fromEntries(new FormData(form)), ...extra };
    await accountFlow.run(action, values);
    form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input => { input.value = ""; });
  }
  return <form className={styles.form} onSubmit={event => { void submit(event); }}><fieldset disabled={disabled} className={styles.form}>{children}<button type="submit">{label}</button></fieldset></form>;
}
function Profile({ user, disabled }: { user: CustomerProfile; disabled: boolean }) {
  return <><div className={styles.card}><h2>Tus datos</h2><p>{user.email}</p><p className={styles.muted}>Correo verificado{user.pending_email ? ` · Pendiente de verificar: ${user.pending_email}` : ""}</p><p>Ausencias registradas: <strong className={styles.count}>{user.no_show_count}</strong></p></div><div className={styles.grid}>
    <section className={styles.card}><h2>Datos personales</h2><ActionForm action="profile" label="Guardar mis datos" disabled={disabled}><Field name="full_name" label="Nombre y apellidos" value={user.full_name} autoComplete="name" /><Field name="mobile" label="Número de móvil" type="tel" value={user.mobile} autoComplete="tel" /></ActionForm></section>
    <section className={styles.card}><h2>Cambiar correo</h2><p>El correo actual seguirá funcionando hasta verificar la nueva dirección.</p><ActionForm action="email-change" label="Verificar nuevo correo" disabled={disabled}><Field name="email" label="Nuevo correo electrónico" type="email" autoComplete="email" /><Field name="current_password" label="Contraseña actual para cambiar el correo" type="password" autoComplete="current-password" /></ActionForm></section>
    <section className={styles.card}><h2>Cambiar contraseña</h2><ActionForm action="password-change" label="Guardar contraseña" disabled={disabled}><Field name="current_password" label="Contraseña actual" type="password" autoComplete="current-password" /><Field name="password" label="Nueva contraseña" type="password" autoComplete="new-password" /><Field name="password_confirmation" label="Confirmar nueva contraseña" type="password" autoComplete="new-password" /></ActionForm></section>
  </div></>;
}
const statuses = { confirmed: "Confirmada", arrived: "En el restaurante", completed: "Finalizada", cancelled: "Cancelada", no_show: "No asistió" };
function CancelDialog({ reservation, disabled, onClose }: { reservation: CustomerReservation; disabled: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={dialog} className={`${styles.page} ${styles.dialog}`} aria-labelledby="cancel-title" onCancel={event => { if (disabled) event.preventDefault(); else onClose(); }}><h2 id="cancel-title">Cancelar mi reserva</h2><p>{reservation.local_date} · {reservation.local_time}. La cancelación se conservará en tu histórico y no generará una ausencia.</p><div className={styles.actions}><button autoFocus disabled={disabled} onClick={onClose}>Volver</button><button className={styles.primary} disabled={disabled} onClick={() => { void accountFlow.save(reservation, "cancel", { expected_revision: reservation.revision }).then(() => { if (!accountFlow.hasPending()) onClose(); }); }}>Confirmar cancelación</button></div></dialog>;
}
function AccountContent({ user }: { user: CustomerProfile }) {
  const { state, flow } = useAccount();
  const [section, setSection] = useState<"upcoming" | "history" | "profile">("upcoming");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<CustomerReservation | null>(null), [cancel, setCancel] = useState<CustomerReservation | null>(null);
  const locked = state.busy || flow.hasPending();
  useEffect(() => {
    let previous = flow.getSnapshot().completedOperation;
    return flow.subscribe(() => {
      const completed = flow.getSnapshot().completedOperation;
      if (completed === previous) return;
      previous = completed;
      if (completed?.action === "edit") setEdit(current => current?.id === completed.id ? null : current);
      if (completed?.action === "cancel") setCancel(current => current?.id === completed.id ? null : current);
    });
  }, [flow]);
  useEffect(() => { if (section !== "profile") void flow.loadReservations(section, page); }, [flow, section, page, state.message]);
  return <><div className={styles.actions}><Link to="/reservas" className={styles.link}>Hacer una reserva</Link><button disabled={state.busy} onClick={() => { void flow.run("logout"); }}>Cerrar sesión</button></div>
    <nav className={styles.tabs} aria-label="Secciones de mi cuenta">{([["upcoming", "Próximas reservas"], ["history", "Mi histórico"], ["profile", "Mis datos"]] as const).map(([key, title]) => <button key={key} aria-pressed={section === key} disabled={locked} onClick={() => { setSection(key); setPage(1); }}>{title}</button>)}</nav>
    {section === "profile" ? <Profile user={user} disabled={locked} /> : <section aria-label={section === "upcoming" ? "Próximas reservas" : "Mi histórico"}>
      {state.busy && !flow.hasPending() && <p role="status">Consultando tus reservas…</p>}
      {state.reservations?.reservations.map(r => <article key={r.id} className={styles.card}><h2>{r.local_date} · {r.local_time}</h2><p>{r.guest_count} comensales · {r.absence_corrected ? "Ausencia corregida" : statuses[r.status]}</p><p>{r.name} · {r.phone}</p><p className={styles.muted}>Hora del restaurante · {r.time_zone}<br />{r.confirmation_code}</p><div className={styles.actions}>{r.can_modify && <button disabled={locked} onClick={() => setEdit(r)}>Modificar mi reserva</button>}{r.can_cancel && <button disabled={locked} onClick={() => setCancel(r)}>Cancelar mi reserva</button>}</div></article>)}
      {state.reservations?.reservations.length === 0 && <p>No tienes reservas en esta sección.</p>}
      <div className={styles.actions}><button disabled={locked || page === 1} onClick={() => setPage(p => p - 1)}>Anterior</button><span>Página {page}</span><button disabled={locked || !state.reservations?.has_more} onClick={() => setPage(p => p + 1)}>Siguiente</button><button disabled={locked} onClick={() => { void flow.loadSession(true).then(() => flow.loadReservations(section as "upcoming" | "history", page)); }}>Actualizar</button></div>
    </section>}
    {edit && !flow.hasPending() && <ReservationEditor reservation={edit} locked={state.busy} onClose={() => setEdit(null)} />}
    {cancel && !flow.hasPending() && <CancelDialog reservation={cancel} disabled={state.busy} onClose={() => setCancel(null)} />}
  </>;
}
export default function Account() {
  const { state, flow } = useAccount(); const location = useLocation();
  const [mode, setMode] = useState<"login" | "register" | "recover" | "resend">("login");
  const [tokens] = useState(() => Object.fromEntries(new URLSearchParams(location.hash.slice(1))));
  const verify = location.pathname.endsWith("/verificar"), reset = location.pathname.endsWith("/restablecer");
  const [wait, setWait] = useState(0);
  useEffect(() => { const old = document.title; document.title = "Mi cuenta | Restaurante Alfonso"; if (location.hash) window.history.replaceState(window.history.state, "", location.pathname); return () => { document.title = old; }; }, [location.hash, location.pathname]);
  useEffect(() => { const timer = window.setInterval(() => setWait(flow.waitSeconds()), 1000); return () => window.clearInterval(timer); }, [flow]);
  const disabled = state.busy || !state.session || wait > 0;
  return <main className={styles.page}><h1>Mi cuenta</h1><p className={styles.intro}>Tus datos y tus reservas, siempre a mano. También puedes reservar sin crear una cuenta.</p>
    {state.error && <p role="alert" className={styles.notice}>{state.error}</p>}{state.message && <p role="status" className={styles.notice}>{state.message}</p>}{wait > 0 && <p role="status">Espera {wait} segundos antes de volver a intentarlo.</p>}
    {flow.hasPending() && <div className={styles.notice}><p>Hay una operación pendiente de comprobar. Conserva esta página abierta.</p><button disabled={state.busy || wait > 0} onClick={() => { void flow.loadSession(true); }}>Comprobar sesión</button>{state.submission === "uncertain" && <button disabled={state.busy || wait > 0} onClick={() => { void flow.retry(); }}>Repetir la misma operación</button>}</div>}
    {verify || reset ? <section className={styles.card}><h2>{verify ? "Verificar mi correo" : "Restablecer mi contraseña"}</h2>{tokens.uid && tokens.token ? <ActionForm action={verify ? "verify-email" : "password-reset/confirm"} extra={tokens} label={verify ? "Verificar correo" : "Guardar nueva contraseña"} disabled={disabled}>{reset && <><Field name="password" label="Nueva contraseña" type="password" autoComplete="new-password" /><Field name="password_confirmation" label="Confirmar nueva contraseña" type="password" autoComplete="new-password" /></>}</ActionForm> : <p>Abre el enlace que has recibido por correo electrónico.</p>}<Link to="/mi-cuenta">Volver a mi cuenta</Link></section>
      : state.session?.authenticated && state.session.user ? <AccountContent key={state.session.user.id} user={state.session.user} />
      : <><nav className={styles.tabs} aria-label="Acceso a mi cuenta">{([["login", "Iniciar sesión"], ["register", "Crear cuenta"], ["recover", "Recuperar contraseña"], ["resend", "Reenviar verificación"]] as const).map(([key, title]) => <button key={key} disabled={state.busy} aria-pressed={mode === key} onClick={() => setMode(key)}>{title}</button>)}</nav><section className={styles.card}>
        {state.status === "loading" || state.status === "idle" ? <p role="status">Preparando acceso…</p> : state.status === "error" ? <button onClick={() => { void flow.loadSession(true); }}>Actualizar acceso</button> : <ActionForm key={mode} action={{ login: "login", register: "register", recover: "password-reset", resend: "resend-verification" }[mode]} label={{ login: "Entrar en mi cuenta", register: "Crear mi cuenta", recover: "Enviar enlace de recuperación", resend: "Enviar verificación" }[mode]} disabled={disabled}>
          {mode === "register" && <><Field name="full_name" label="Nombre y apellidos" autoComplete="name" /><Field name="mobile" label="Número de móvil" type="tel" autoComplete="tel" /></>}
          <Field name="email" label="Correo electrónico" type="email" autoComplete="email" />
          {(mode === "login" || mode === "register") && <Field name="password" label="Contraseña" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} />}
          {mode === "register" && <Field name="password_confirmation" label="Confirmar contraseña" type="password" autoComplete="new-password" />}
        </ActionForm>}
      </section><Link to="/reservas">Reservar sin iniciar sesión</Link></>}
  </main>;
}
