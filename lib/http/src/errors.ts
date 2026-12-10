export type UpstreamErrorKind = "http" | "timeout" | "network" | "schema" | "rpc";

export interface UpstreamErrorInit {
  service: string;
  kind: UpstreamErrorKind;
  url: string;
  status?: number;
  code?: number;
  body?: string;
  retryAfterMs?: number;
  cause?: unknown;
}

/** Any failure talking to an external provider. `url` is always redacted. */
export class UpstreamError extends Error {
  override name = "UpstreamError";
  readonly service: string;
  readonly kind: UpstreamErrorKind;
  readonly url: string;
  readonly status: number | undefined;
  readonly code: number | undefined;
  readonly body: string | undefined;
  /** Provider's Retry-After hint, when it sent one. */
  readonly retryAfterMs: number | undefined;

  constructor(message: string, init: UpstreamErrorInit) {
    super(message, { cause: init.cause });
    this.service = init.service;
    this.kind = init.kind;
    this.url = init.url;
    this.status = init.status;
    this.code = init.code;
    this.body = init.body;
    this.retryAfterMs = init.retryAfterMs;
  }

  get retryable(): boolean {
    if (this.kind === "timeout" || this.kind === "network") return true;
    if (this.kind === "http" && this.status !== undefined) {
      return this.status === 429 || this.status >= 500;
    }
    return false;
  }
}
