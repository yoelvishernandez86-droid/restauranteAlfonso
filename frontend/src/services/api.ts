/** Transporte común: mismo origen, cookies, CSRF, timeout y errores sin detalles internos. */
import type { ErrorDTO, FieldErrorsDTO } from "../types/reservation-api.type.ts";

export class ReservationAPIError extends Error {
  kind: "http" | "connection" | "protocol" | "cancelled";
  status: number;
  code: string;
  fields: FieldErrorsDTO;
  retryAfter: number;
  constructor(kind: ReservationAPIError["kind"], status = 0, code = "", fields: FieldErrorsDTO = {}, retryAfter = 0) {
    super("No se pudo completar la solicitud de reservas.");
    this.kind = kind; this.status = status; this.code = code; this.fields = fields; this.retryAfter = retryAfter;
  }
}
export function errorEnvelope(value: unknown): value is ErrorDTO {
  const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  const fields = (v: unknown, depth = 0): boolean => depth < 10 && record(v) && Object.values(v).every(items =>
    Array.isArray(items) ? items.every(item => record(item) && typeof item.code === "string" && typeof item.message === "string") : fields(items, depth + 1));
  return record(value) && record(value.error) && typeof value.error.code === "string" && typeof value.error.message === "string" && fields(value.error.fields);
}
export function retryAfterSeconds(headers: Headers): number {
  const raw = headers.get("Retry-After");
  if (!raw) return 0;
  if (/^[0-9]+$/.test(raw)) return Math.min(Number(raw), 86400);
  // Una fecha Retry-After se compara con Date del SERVIDOR, nunca con el reloj del dispositivo.
  const server = Date.parse(headers.get("Date") ?? "");
  const target = Date.parse(raw);
  return Number.isFinite(server) && Number.isFinite(target) ? Math.min(86400, Math.max(0, Math.ceil((target - server) / 1000))) : 0;
}
export class APIClient {
  fetcher: typeof fetch;
  timeout: number;
  constructor(fetcher: typeof fetch = globalThis.fetch.bind(globalThis), timeout = 15_000) { this.fetcher = fetcher; this.timeout = timeout; }
  async request<T>(path: string, decode: (data: unknown) => T, options: { signal?: AbortSignal; body?: string; key?: string; csrf?: string } = {}): Promise<T> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    options.signal?.addEventListener("abort", cancel, { once: true });
    if (options.signal?.aborted) controller.abort();
    const timer = setTimeout(cancel, this.timeout);
    try {
      const response = await this.fetcher(`/api/v1/${path}`, {
        method: options.body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { Accept: "application/json", ...(options.body === undefined ? {} : { "Content-Type": "application/json", "X-CSRFToken": options.csrf ?? "", "Idempotency-Key": options.key ?? "" }) },
        ...(options.body === undefined ? {} : { body: options.body }),
      });
      let data: unknown;
      const protocolError = () => new ReservationAPIError("protocol", response.status, "", {}, retryAfterSeconds(response.headers));
      if (!response.headers.get("Content-Type")?.toLowerCase().includes("application/json")) throw protocolError();
      try { data = await response.json(); } catch { throw protocolError(); }
      if (!response.ok) {
        if (!errorEnvelope(data)) throw protocolError();
        throw new ReservationAPIError("http", response.status, data.error.code, data.error.fields, retryAfterSeconds(response.headers));
      }
      if (response.status !== (options.body === undefined ? 200 : 201)) throw protocolError();
      try { return decode(data); } catch { throw protocolError(); }
    } catch (error) {
      if (error instanceof ReservationAPIError) throw error;
      throw new ReservationAPIError(options.signal?.aborted ? "cancelled" : "connection");
    } finally { clearTimeout(timer); options.signal?.removeEventListener("abort", cancel); }
  }
}
