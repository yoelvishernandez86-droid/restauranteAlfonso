import { APIClient, errorEnvelope, ReservationAPIError, retryAfterSeconds } from "./api.ts";

export type ReviewStatus = "new" | "read" | "archived";
export type PrivateReview = { id: string; name: string; comment: string; created_at: string; status: ReviewStatus; revision: number };
export type ReviewQR = { revision: number; active: boolean; url: string | null; updated_at: string };
export type ReviewPage = { reviews: PrivateReview[]; page: number; has_more: boolean };
export type ReviewReceipt = { id: string; received: true; created_at: string };

const object = (v: unknown): Record<string, unknown> => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("object"); return v as Record<string, unknown>; };
const text = (v: unknown) => { if (typeof v !== "string") throw new Error("string"); return v; };
const bool = (v: unknown) => { if (typeof v !== "boolean") throw new Error("boolean"); return v; };
const integer = (v: unknown, min = 1) => { if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) throw new Error("integer"); return v; };
const date = (v: unknown) => { const result = text(v); if (!Number.isFinite(Date.parse(result))) throw new Error("date"); return result; };
const uuid = (v: unknown) => { const result = text(v); if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(result)) throw new Error("uuid"); return result; };

export function decodeReview(value: unknown): PrivateReview {
  const v = object(value), status = text(v.status);
  if (!["new", "read", "archived"].includes(status)) throw new Error("status");
  return { id: uuid(v.id), name: text(v.name), comment: text(v.comment), created_at: date(v.created_at), status: status as ReviewStatus, revision: integer(v.revision) };
}
export function decodeReviewPage(value: unknown): ReviewPage {
  const v = object(value); if (!Array.isArray(v.reviews) || v.reviews.length > 25) throw new Error("reviews");
  return { reviews: v.reviews.map(decodeReview), page: integer(v.page), has_more: bool(v.has_more) };
}
export function decodeReviewQR(value: unknown): ReviewQR | null {
  const v = object(value); if (v.qr === null) return null;
  const q = object(v.qr), active = bool(q.active), url = q.url === null ? null : text(q.url);
  if (active !== (url !== null)) throw new Error("active");
  if (url !== null) {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.pathname !== "/comentarios" || !new URLSearchParams(parsed.hash.slice(1)).get("token")) throw new Error("url");
  }
  return { revision: integer(q.revision), active, url, updated_at: date(q.updated_at) };
}
export function decodeReviewReceipt(value: unknown): ReviewReceipt {
  const v = object(value); if (v.received !== true) throw new Error("received");
  return { id: uuid(v.id), received: true, created_at: date(v.created_at) };
}
export class ReviewsAPI {
  readonly transport: APIClient;
  constructor(transport = new APIClient()) { this.transport = transport; }
  session() { return this.transport.request("reviews/session/", value => {
    const token = text(object(value).csrf_token); if (!/^[a-zA-Z0-9]{64}$/.test(token)) throw new Error("csrf"); return token;
  }); }
  access(token: string, csrf: string) { return this.transport.request("reviews/access/", value => {
    const v = object(value); return { form_token: text(v.form_token), minimum_wait_seconds: integer(v.minimum_wait_seconds, 0) };
  }, { body: JSON.stringify({ token }), csrf }); }
  submit(body: string, csrf: string) { return this.transport.request("reviews/", decodeReviewReceipt, { body, csrf }); }
  qr() { return this.transport.request("manager/reviews/qr/", decodeReviewQR); }
  rotate(revision: number | null, csrf: string) { return this.transport.request("manager/reviews/qr/", decodeReviewQR, { body: JSON.stringify({ expected_revision: revision }), csrf }); }
  revoke(revision: number, csrf: string) { return this.transport.request("manager/reviews/qr/revoke/", decodeReviewQR, { body: JSON.stringify({ expected_revision: revision }), csrf }); }
  list(status: ReviewStatus | "all", page = 1) { return this.transport.request(`manager/reviews/?status=${status}&page=${page}`, decodeReviewPage); }
  manage(review: PrivateReview, status: ReviewStatus, csrf: string) {
    return this.transport.request(`manager/reviews/${review.id}/`, decodeReview, { body: JSON.stringify({ status, expected_revision: review.revision }), csrf });
  }
  async download(): Promise<Blob> {
    const response = await this.transport.fetcher("/api/v1/manager/reviews/qr/download/", { credentials: "same-origin", cache: "no-store", headers: { Accept: "image/svg+xml, application/json" }, signal: AbortSignal.timeout(this.transport.timeout) });
    if (!response.ok) {
      const data: unknown = await response.json();
      if (!errorEnvelope(data)) throw new ReservationAPIError("protocol", response.status);
      throw new ReservationAPIError("http", response.status, data.error.code, data.error.fields, retryAfterSeconds(response.headers));
    }
    if (!response.headers.get("Content-Type")?.includes("image/svg+xml")) throw new ReservationAPIError("protocol", response.status);
    return response.blob();
  }
}

export function reviewError(error: unknown): string {
  if (!(error instanceof ReservationAPIError)) return "No se pudo completar la solicitud. Comprueba la conexión.";
  const messages: Record<string, string> = {
    REVIEW_ACCESS_INVALID: "Este QR ya no está disponible. Pide al restaurante el código actual.",
    REVIEW_FORM_INVALID: "El formulario ha caducado o la sesión ha cambiado. Abre de nuevo el enlace del QR.",
    REVIEW_TOO_FAST: "Espera unos segundos antes de enviar el comentario.",
    REVIEW_COOLDOWN: "Ya hemos recibido tu comentario. Espera antes de enviar otro.",
    REVIEW_FORM_REUSED: "Este envío ya fue utilizado. Consulta al restaurante antes de repetirlo.",
    REVIEW_CHANGED: "Otra sesión ha modificado el comentario. Actualiza la lista.",
    REVIEW_QR_CHANGED: "El QR ha cambiado. Consulta el código actual antes de actuar.",
    RATE_LIMITED: "Hay demasiadas solicitudes. Espera antes de volver a intentarlo.",
    PERMISSION_DENIED: "La sesión ya no tiene permiso. Vuelve a acceder como encargado.",
    CSRF_FAILED: "La sesión ha cambiado. Abre de nuevo el enlace antes de enviar.",
    INVALID_INPUT: "Revisa el nombre y el comentario antes de enviar.",
  };
  return messages[error.code] ?? "No se pudo completar la solicitud. Comprueba la conexión.";
}
