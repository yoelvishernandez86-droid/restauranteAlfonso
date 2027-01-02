import { ReservationAPIError } from "./api.ts";
import { ReviewsAPI, reviewError } from "./reviews-api.ts";
import type { ReviewReceipt } from "./reviews-api.ts";

type State = { phase: "idle" | "loading" | "ready" | "sending" | "uncertain" | "sent" | "unavailable"; error: string; retryUntil: number; receipt: ReviewReceipt | null };
export class ReviewFormFlow {
  private state: State = { phase: "idle", error: "", retryUntil: 0, receipt: null };
  private listeners = new Set<() => void>();
  private opening: Promise<void> | null = null;
  private csrf = "";
  private formToken = "";
  private pending: string | null = null;
  private uncertain = false;
  readonly api: ReviewsAPI;
  private clock: () => number;
  constructor(api = new ReviewsAPI(), clock = () => performance.now()) { this.api = api; this.clock = clock; }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<State>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  waitSeconds = () => Math.max(0, Math.ceil((this.state.retryUntil - this.clock()) / 1000));
  open = (token: string): Promise<void> => {
    if (this.opening) return this.opening;
    if (this.state.phase !== "idle") return Promise.resolve();
    if (!token) { this.set({ phase: "unavailable", error: "Abre el enlace del QR del restaurante para dejar tu comentario." }); return Promise.resolve(); }
    this.set({ phase: "loading", error: "" });
    this.opening = this.api.session().then(async csrf => {
      this.csrf = csrf;
      const form = await this.api.access(token, csrf); this.formToken = form.form_token;
      this.set({ phase: "ready", retryUntil: this.clock() + form.minimum_wait_seconds * 1000 });
    }).catch(error => { this.set({ phase: "unavailable", error: reviewError(error) }); }).finally(() => { this.opening = null; });
    return this.opening;
  };
  submit = (name: string, comment: string, website = "") => {
    if (this.state.phase !== "ready" || this.pending || this.waitSeconds()) return Promise.resolve(false);
    this.pending = JSON.stringify({ form_token: this.formToken, name: name.trim(), comment: comment.trim(), website });
    return this.send();
  };
  retry = () => this.state.phase === "uncertain" && !this.waitSeconds() ? this.send() : Promise.resolve(false);
  private async send(): Promise<boolean> {
    if (!this.pending || this.state.phase === "sending") return false;
    this.set({ phase: "sending", error: "" });
    try {
      const receipt = await this.api.submit(this.pending, this.csrf);
      this.pending = null;
      this.set({ phase: "sent", receipt, error: "" }); return true;
    } catch (error) {
      const e = error instanceof ReservationAPIError ? error : new ReservationAPIError("connection");
      const until = this.clock() + e.retryAfter * 1000;
      if (e.kind === "http" && [403, 404, 409].includes(e.status)) {
        this.set({ phase: "unavailable", error: reviewError(e) });
      } else if (this.uncertain || e.kind !== "http" || ![400, 429].includes(e.status)) {
        this.uncertain = true;
        this.set({ phase: "uncertain", retryUntil: Math.max(this.state.retryUntil, until), error: "El comentario puede haberse guardado. Conservamos el mismo envío para comprobarlo sin duplicarlo." });
      } else {
        this.pending = null;
        this.set({ phase: "ready", retryUntil: Math.max(this.state.retryUntil, until), error: reviewError(e) });
      }
      return false;
    }
  }
}
