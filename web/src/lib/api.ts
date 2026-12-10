import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import {
  Alerts,
  ApiError,
  CaseDetail,
  CaseSummary,
  Graph,
  Live,
  Matrix,
  Meta,
  type Params,
  Report,
  ReportCreated,
  SimulationResponse,
  Snapshot,
  ValidationResponse,
} from "./schemas.ts";

export const API_BASE = import.meta.env.VITE_STRATUM_API_BASE ?? "http://127.0.0.1:4200";

export class ApiRequestError extends Error {
  override name = "ApiRequestError";
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: init?.body ? { "content-type": "application/json" } : undefined,
    });
  } catch {
    throw new ApiRequestError("Stratum's API is unreachable. Check your connection and retry.", 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = ApiError.safeParse(body);
    throw new ApiRequestError(
      parsed.success ? parsed.data.message : `Request failed (${response.status})`,
      response.status,
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    console.error("Unexpected API response", path, parsed.error);
    throw new ApiRequestError("The API returned data this page does not understand.", 0);
  }
  return parsed.data;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const api = {
  health: () => fetch(`${API_BASE}/health`).then((r) => r.ok),
  meta: () => request("/v1/meta", Meta),
  snapshot: () => request("/v1/snapshots/latest", Snapshot),
  graph: () => request("/v1/graph", Graph),
  live: () => request("/v1/live", Live),
  matrix: (q: { shock: number; alpha: number; w: number; custodians: string }) =>
    request(
      `/v1/matrix?${new URLSearchParams({
        shock: String(q.shock),
        alpha: String(q.alpha),
        w: String(q.w),
        custodians: q.custodians,
      })}`,
      Matrix,
    ),
  simulate: (params: Params, snapshotId?: string) =>
    request("/v1/simulations", SimulationResponse, post({ params, snapshotId })),
  validation: () => request("/v1/research/validation", ValidationResponse),
  alerts: () => request("/v1/alerts", Alerts),
  cases: () => request("/v1/research/cases", CaseSummary.array()),
  case: (id: string) => request(`/v1/research/cases/${id}`, CaseDetail),
  createReport: (snapshotId: string, params: Params) =>
    request("/v1/reports", ReportCreated, post({ snapshotId, params })),
  report: (id: string) => request(`/v1/reports/${id}`, Report),
  reportMarkdownUrl: (id: string) => `${API_BASE}/v1/reports/${id}/export.md`,
};

// Snapshots change every few hours, so one fetch per page load is enough.
const cache = new Map<string, Promise<unknown>>();

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  retry: () => void;
}

/** Loads once per key and shares the result between pages; retry clears the cached failure. */
export function useLoad<T>(key: string | null, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({
    key: null,
    data: null,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: key identifies the request; load is recreated every render
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let promise = cache.get(key) as Promise<T> | undefined;
    if (!promise) {
      promise = load();
      cache.set(key, promise);
    }
    promise.then(
      (data) => live && setState({ key, data, error: null }),
      (e: unknown) => {
        cache.delete(key);
        if (live) setState({ key, data: null, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = state.key === key;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: key !== null && (!current || (state.data === null && state.error === null)),
    retry,
  };
}

export const useMeta = () => useLoad("meta", api.meta);
export const useSnapshot = () => useLoad("snapshot", api.snapshot);

export interface AlertsState {
  data: Alerts | null;
  error: string | null;
}

/** The watcher passes every few minutes; a minute's poll keeps new alerts close to on time. */
export function useAlerts(intervalMs = 60_000): AlertsState {
  const [state, setState] = useState<AlertsState>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    const load = () => {
      if (document.hidden) return;
      api.alerts().then(
        (data) => live && setState({ data, error: null }),
        (e: unknown) =>
          live && setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) })),
      );
    };
    load();
    const t = setInterval(load, intervalMs);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, [intervalMs]);
  return state;
}

export interface LiveState {
  data: Live | null;
  error: string | null;
  /** When this page last heard from the API, so a stalled feed shows as stalled. */
  checkedAt: number | null;
}

/** Polls the live feed; the API reads prices once a minute, so 20 seconds is never far behind. */
export function useLive(intervalMs = 20_000): LiveState {
  const [state, setState] = useState<LiveState>({ data: null, error: null, checkedAt: null });
  useEffect(() => {
    let live = true;
    const load = () => {
      if (document.hidden) return;
      api.live().then(
        (data) => live && setState({ data, error: null, checkedAt: Date.now() }),
        (e: unknown) =>
          live && setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) })),
      );
    };
    load();
    const t = setInterval(load, intervalMs);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, [intervalMs]);
  return state;
}
