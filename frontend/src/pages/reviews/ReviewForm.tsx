import { useEffect, useState, useSyncExternalStore } from "react";
import { MessageSquare } from "lucide-react";
import { ReviewFormFlow } from "../../services/reviewFormFlow.ts";
import styles from "./Reviews.module.css";

export default function ReviewForm() {
  const [flow] = useState(() => new ReviewFormFlow());
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
  const [name, setName] = useState(""), [comment, setComment] = useState(""), [website, setWebsite] = useState("");
  const [wait, setWait] = useState(0);
  useEffect(() => { void flow.open(token); }, [flow, token]);
  useEffect(() => {
    const old = document.title; document.title = "Tu comentario | Restaurante Alfonso";
    const robots = document.createElement("meta"), referrer = document.createElement("meta");
    robots.name = "robots"; robots.content = "noindex, nofollow, noarchive";
    referrer.name = "referrer"; referrer.content = "no-referrer"; document.head.append(robots, referrer);
    return () => { document.title = old; robots.remove(); referrer.remove(); };
  }, []);
  useEffect(() => {
    const update = () => setWait(flow.waitSeconds()); update();
    const timer = window.setInterval(update, 250); return () => window.clearInterval(timer);
  }, [flow, state.retryUntil]);
  const locked = state.phase !== "ready";
  return <main className={styles.publicPage}><div className={styles.publicCard}><p className={styles.brand}>ALFONSO</p><MessageSquare size={30} aria-hidden className={styles.icon} /><h1>¿Cómo ha ido tu visita?</h1><p className={styles.intro}>Nos ayuda saber qué has disfrutado y qué podemos mejorar. Tu comentario llegará de forma privada al encargado.</p>
    {state.error && <p role="alert" className={styles.notice}>{state.error}</p>}
    {(state.phase === "idle" || state.phase === "loading") && <p role="status">Preparando el formulario…</p>}
    {state.phase === "sent" ? <div role="status" className={styles.success}><h2>Gracias por tu comentario</h2><p>El restaurante lo ha recibido de forma privada.</p></div> : ["ready", "sending", "uncertain"].includes(state.phase) && <form onSubmit={event => { event.preventDefault(); void flow.submit(name, comment, website); }}>
      <fieldset disabled={locked}><label htmlFor="review-name">Nombre</label><input id="review-name" autoComplete="given-name" required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)} /><label htmlFor="review-comment">Comentario</label><textarea id="review-comment" required minLength={5} maxLength={2000} rows={6} value={comment} onChange={event => setComment(event.target.value)} /><p className={styles.muted}>{comment.length} / 2000 caracteres</p><div className={styles.honeypot} aria-hidden="true"><label>Sitio web<input tabIndex={-1} autoComplete="off" value={website} onChange={event => setWebsite(event.target.value)} /></label></div><button className={styles.primary} disabled={wait > 0 || name.trim().length < 2 || comment.trim().length < 5}>{state.phase === "sending" ? "Enviando…" : "Enviar comentario"}</button></fieldset>
      {state.phase === "uncertain" && <button className={styles.primary} type="button" disabled={wait > 0} onClick={() => { void flow.retry(); }}>Comprobar el mismo envío</button>}
      {wait > 0 && <p role="status" className={styles.muted}>Podrás enviar en {wait} s.</p>}
    </form>}
    <p className={styles.footnote}>No necesitas una cuenta. Solo pedimos tu nombre y tu comentario; no se publicarán automáticamente.</p>
  </div></main>;
}
