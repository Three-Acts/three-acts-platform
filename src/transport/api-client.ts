import { ApiRequestError, readApiData } from "./response.js";
import { websiteApiBase } from "../scope.js";

export { ApiRequestError, type ApiEnvelope, type ApiRequestErrorKind } from "./response.js";

export type ApiClientOptions = {
  /** Defaults to "/api". An empty string is treated the same as "unset". */
  baseUrl?: string;
  /** Called on every request; return a token to attach `Authorization: Bearer <token>`. */
  getAuthToken?: () => Promise<string | null> | string | null;
  /** Abort a request that takes longer than this. Defaults to 20s. */
  timeoutMs?: number;
  workspace?: string;
  site?: string;
  fetch?: typeof globalThis.fetch;
};

const DEFAULT_TIMEOUT_MS = 20_000;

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
    const token = options.getAuthToken ? await options.getAuthToken() : null;
    const headers = new Headers(init?.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    if (options.workspace) {
      headers.set("X-Workspace", options.workspace);
      if (!options.site) headers.delete("X-Site");
    }
    if (options.site) headers.set("X-Site", options.site);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (typeof init?.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const deadline = new AbortController();
    const signal = init?.signal ? AbortSignal.any([init.signal, deadline.signal]) : deadline.signal;
    const timer = setTimeout(() => deadline.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...init,
        headers,
        signal,
        redirect: "error"
      });
      return await readApiData<TData>(response);
    } catch (error) {
      if (signal.aborted && init?.signal?.aborted && signal.reason === init.signal.reason) {
        throw new ApiRequestError("aborted", "aborted", "The API request was cancelled.");
      }
      if (deadline.signal.aborted) {
        throw new ApiRequestError("timeout", "timeout", `The API did not respond within ${timeoutMs}ms.`);
      }
      if (error instanceof ApiRequestError) throw error;
      throw new ApiRequestError("network", "network_error", error instanceof Error ? error.message : "The API is unavailable.");
    } finally {
      clearTimeout(timer);
    }
  }

  return { apiBaseUrl, apiUrl, apiFetch };
}
