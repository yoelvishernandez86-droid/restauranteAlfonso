import { useEffect, useRef, useState } from "react";
import { ReservationAPIError } from "../../services/api.ts";
import { ReviewsAPI, reviewError } from "../../services/reviews-api.ts";
import type { PrivateReview, ReviewPage, ReviewQR, ReviewStatus } from "../../services/reviews-api.ts";
import { managerFlow } from "../../services/staffFlow.ts";
import styles from "./Reviews.module.css";

const labels = { new: "Nuevo", read: "Leído", archived: "Archivado" };
function QRConfirmation({ action, busy, onClose, onConfirm }: { action: "renew" | "revoke"; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="review-qr-confirm-title" onCancel={event => { if (busy) event.preventDefault(); else onClose(); }}><h2 id="review-qr-confirm-title">{action === "renew" ? "Renovar el QR" : "Revocar el QR"}</h2><p>El enlace anterior y los QR impresos dejarán de admitir comentarios. Los comentarios recibidos se conservarán.</p><div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={onClose}>Volver</button><button className={styles.primary} disabled={busy} onClick={onConfirm}>{action === "renew" ? "Confirmar renovación" : "Confirmar revocación"}</button></div></dialog>;
}

export default function ManagerReviews({ disabled }: { disabled: boolean }) {
  const [api] = useState(() => new ReviewsAPI());
  const [loaded, setLoaded] = useState(false), [qr, setQR] = useState<ReviewQR | null>(null);
  const [result, setResult] = useState<ReviewPage | null>(null), [filter, setFilter] = useState<ReviewStatus | "all">("new");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<"renew" | "revoke" | null>(null);
  const working = useRef(false);
  const locked = disabled || busy;
  const csrf = () => managerFlow.getSnapshot().session?.csrf_token ?? "";
  async function fetchState(status = filter, page = 1) {
    const [current, comments] = await Promise.all([api.qr(), api.list(status, page)]);
    setQR(current); setResult(comments); setLoaded(true);
  }
  async function perform(task: () => Promise<void>, refreshQR = false) {
    if (disabled || working.current) return;
    working.current = true; setBusy(true); setError(""); setMessage("");
    try { await task(); }
    catch (e) {
      setError(reviewError(e));
      if (e instanceof ReservationAPIError && [403, 429].includes(e.status)) managerFlow.reportError(e);
      if (e instanceof ReservationAPIError && e.status === 403) { setQR(null); setResult(null); setLoaded(false); }
      else if (refreshQR) {
        try { setQR(await api.qr()); } catch { setQR(null); setLoaded(false); }
      } else { setResult(null); }
    } finally { working.current = false; setBusy(false); setConfirmation(null); }
  }
  function changeQR(revoke = false) {
    void perform(async () => {
      const current = revoke && qr ? await api.revoke(qr.revision, csrf()) : await api.rotate(qr?.revision ?? null, csrf());
      if (!current || current.active === revoke || current.revision !== (qr?.revision ?? 0) + 1) throw new ReservationAPIError("protocol", 201);
      setQR(current); setMessage(revoke ? "QR revocado. Los comentarios recibidos se conservan." : "QR disponible. Puedes descargarlo e imprimirlo.");
    }, true);
  }
  function manage(row: PrivateReview, status: ReviewStatus) {
    void perform(async () => {
      const updated = await api.manage(row, status, csrf());
      if (updated.id !== row.id || updated.status !== status || updated.revision !== row.revision + 1) throw new ReservationAPIError("protocol", 201);
      await fetchState(filter, result?.page ?? 1); setMessage("Comentario actualizado.");
    });
  }
  function download() {
    void perform(async () => {
      const blob = await api.download(), url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = "alfonso-comentarios-qr.svg"; document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  return <section className={styles.panel} aria-labelledby="manager-reviews-title"><h2 id="manager-reviews-title">Comentarios del restaurante</h2><p className={styles.muted}>Recibidos por QR y siempre privados. Puedes leerlos y archivarlos; no se publican en la web.</p><div className={styles.actions}><button className={styles.secondary} disabled={locked} onClick={() => { void perform(() => fetchState()); }}>Consultar comentarios y QR</button>{loaded && <button className={styles.secondary} disabled={locked} onClick={() => { setLoaded(false); setQR(null); setResult(null); setMessage(""); }}>Ocultar comentarios y QR</button>}</div>
    {error && <p role="alert" className={styles.notice}>{error}</p>}{message && <p role="status" className={styles.notice}>{message}</p>}{busy && <p role="status" className={styles.muted}>Comprobando…</p>}
    {loaded && <div className={styles.grid}><section className={styles.qr} aria-label="QR de comentarios"><h3>Acceso al formulario</h3>{qr ? <><p>{qr.active ? `QR activo · versión ${qr.revision}` : `QR revocado · versión ${qr.revision}`}</p>{qr.active && qr.url && <><img key={qr.revision} src="/api/v1/manager/reviews/qr/download/" alt="Código QR para dejar un comentario privado" width={240} height={240} /><label>Enlace del formulario<input type="url" readOnly value={qr.url} /></label><p className={styles.muted}>Descarga el SVG para imprimirlo sin perder calidad.</p></>}<div className={styles.actions}>{qr.active && <button className={styles.primary} disabled={locked} onClick={download}>Descargar QR</button>}<button className={styles.secondary} disabled={locked} onClick={() => setConfirmation("renew")}>Renovar QR</button>{qr.active && <button className={styles.secondary} disabled={locked} onClick={() => setConfirmation("revoke")}>Revocar QR</button>}</div></> : <><p>No se ha generado un QR.</p><button className={styles.primary} disabled={locked} onClick={() => changeQR()}>Generar QR</button></>}</section>
      <section aria-label="Comentarios privados"><label>Mostrar comentarios<select value={filter} disabled={locked} onChange={event => { const next = event.target.value as ReviewStatus | "all"; setFilter(next); void perform(() => fetchState(next)); }}><option value="new">Nuevos</option><option value="read">Leídos</option><option value="archived">Archivados</option><option value="all">Todos</option></select></label>
        {result?.reviews.length === 0 && <p>No hay comentarios en esta sección.</p>}
        {result?.reviews.map(row => <article key={row.id} className={styles.review} aria-labelledby={`review-${row.id}`}><h3 id={`review-${row.id}`}>{row.name}</h3><time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString("es-ES", { timeZone: "Atlantic/Canary" })} · hora de Canarias</time><p>{row.comment}</p><p className={styles.muted}>{labels[row.status]}</p><div className={styles.actions}>{row.status === "new" && <button className={styles.secondary} disabled={locked} onClick={() => manage(row, "read")}>Marcar como leído</button>}{row.status !== "archived" ? <button className={styles.secondary} disabled={locked} onClick={() => manage(row, "archived")}>Archivar comentario</button> : <button className={styles.secondary} disabled={locked} onClick={() => manage(row, "new")}>Recuperar comentario</button>}</div></article>)}
        {result && <div className={styles.actions}><button className={styles.secondary} disabled={locked || result.page === 1} onClick={() => { void perform(() => fetchState(filter, result.page - 1)); }}>Comentarios anteriores</button><span>Página {result.page}</span><button className={styles.secondary} disabled={locked || !result.has_more} onClick={() => { void perform(() => fetchState(filter, result.page + 1)); }}>Comentarios siguientes</button></div>}
      </section></div>}
    {confirmation && <QRConfirmation action={confirmation} busy={locked} onClose={() => setConfirmation(null)} onConfirm={() => changeQR(confirmation === "revoke")} />}
  </section>;
}
