import { ApiRequestError, readApiData } from "./response.js";
import { websiteApiBase } from "../scope.js";

export { ApiRequestError, type ApiEnvelope, type ApiRequestErrorKind } from "./response.js";

export type ApiClientOptions = {
  /** Defaults to "/api". An empty string is treated the same as "unset". */
  baseUrl?: string;
  /** Return the bearer for this request. Async suppliers can pass the signal to their refresh call. */
  getAuthToken?: (signal: AbortSignal) => Promise<string | null> | string | null;
  /** Only a rejected session bearer, never a credentials or permissions error. */
  onUnauthorized?: (token: string) => void;
  /** One deadline for token lookup, fetch and body consumption. Defaults to 20s. */
  timeoutMs?: number;
  workspace?: string;
  site?: string;
  fetch?: typeof globalThis.fetch;
};

const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * Cancels `request` with the caller's reason when the caller's signal aborts.
 * Stands in for `AbortSignal.any`, which Safari before 17.4 and Chrome before
 * 116 lack. Returns the cleanup that releases the caller's signal.
 */
function followSignal(request: AbortController, caller: AbortSignal | null | undefined): () => void {
  if (!caller) return () => {};
  const abort = () => request.abort(caller.reason);
  if (caller.aborted) abort();
  else caller.addEventListener("abort", abort, { once: true });
  return () => caller.removeEventListener("abort", abort);
}

/**
 * Builds a small, dependency-free API client bound to a base URL. Shared by
 * every app so the same-origin `/api/*` convention, envelope parsing, and
 * error messages stay identical across the web app and the CMS.
 */
export function createApiClient(options: ApiClientOptions = {}) {
  // An empty string is what an unset Vite/Astro env var resolves to at build
  // time, so treat it the same as "unset" rather than requesting a blank
  // base URL.
  const apiBaseUrl = websiteApiBase(options.baseUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  function apiUrl(path: `/${string}`): string {
    const pathname = path.split("?", 1)[0];
    if (!pathname.startsWith("/") || pathname.startsWith("//") || /[\\#]/.test(pathname) ||
        /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(pathname)) {
      throw new Error("Use an API route relative to the configured base URL.");
    }
    return `${apiBaseUrl}${path}`;
  }

  async function apiFetch<TData>(path: `/${string}`, init?: RequestInit): Promise<TData> {
    const url = apiUrl(path);
    const request = new AbortController();
    const { signal } = request;
    const unfollow = followSignal(request, init?.signal);
    const expiresAt = performance.now() + timeoutMs;
    let timedOut = false;
    function expire() {
      if (signal.aborted) return;
      timedOut = true;
      request.abort();
    }
    const timer = setTimeout(expire, timeoutMs);
    let token: string | null = null;
    let cancel: (() => void) | undefined;

    function checkDeadline() {
      // Synchronous work can run past the deadline before the timer gets a turn.
      if (performance.now() >= expiresAt) expire();
    }

    function assertActive() {
      checkDeadline();
      signal.throwIfAborted();
    }

    async function send(): Promise<TData> {
      const headers = new Headers(init?.headers);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      if (options.workspace) {
        headers.set("X-Workspace", options.workspace);
        if (!options.site) headers.delete("X-Site");
      }
      if (options.site) headers.set("X-Site", options.site);
      if (options.getAuthToken) {
        try {
          token = await options.getAuthToken(signal);
          if (token) headers.set("Authorization", `Bearer ${token}`);
        } catch (error) {
          // Site and shopper session guards already return a specific 401.
          if (error instanceof ApiRequestError) throw error;
          throw new ApiRequestError("token", "token_unavailable", "Could not read the current session.");
        }
      }
      if (typeof init?.body === "string" && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }

      // A supplier may ignore cancellation and finish after the caller has left.
      assertActive();
      const response = await fetchImpl(url, { ...init, headers, signal, redirect: "error" });
      assertActive();
      const data = await readApiData<TData>(response);
      assertActive();
      return data;
    }

    try {
      assertActive();
      const interrupted = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
      });
      return await Promise.race([send(), interrupted]);
    } catch (error) {
      checkDeadline();
      if (signal.aborted) {
        if (timedOut) {
          throw new ApiRequestError("timeout", "timeout", "The server took too long to respond. Check your connection and try again.",
            undefined, undefined, { cause: new Error(`The API request took longer than ${timeoutMs}ms.`) });
        }
        throw new ApiRequestError("aborted", "aborted", "The API request was cancelled.");
      }
      if (error instanceof ApiRequestError) {
        if (token && error.status === 401 && error.code === "unauthorized" &&
            !/^\/auth\/(sign-in|sign-up|invitation)(?:[/?]|$)/.test(path)) {
          options.onUnauthorized?.(token);
        }
        throw error;
      }
      throw new ApiRequestError("network", "network_error", "We couldn’t reach the server. Check your connection and try again.",
        undefined, undefined, { cause: error });
    } finally {
      clearTimeout(timer);
      unfollow();
      if (cancel) signal.removeEventListener("abort", cancel);
    }
  }

  return { apiBaseUrl, apiUrl, apiFetch };
}
