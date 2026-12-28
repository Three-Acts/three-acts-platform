import { sameSession, type SessionStore } from "./auth/session-store.js";
import type { ApiFetch } from "./auth/client.js";
import { ApiRequestError } from "./transport/api-client.js";
import type { WebsiteReadOptions } from "./site.js";

export type MemberAccess = { roles: string[]; permissions: string[]; suspended: boolean; identityId?: string };
export type MemberResource = { key: string; content: unknown };
export type LiveData = { key: string; value: unknown; available: number | null; version: number };
/** Keep the same UUID and quantity for retries and for release. */
export type Reservation = { requestId: string; quantity: number };

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
const identityId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function unreadable(): never {
  throw new ApiRequestError("unreadable", "unreadable_response", "The website could not verify this information. Please try again.");
}

export function siteData(apiFetch: ApiFetch, session: SessionStore) {
  // Capture the identity for each operation. A previous tab's delayed response
  // must never reach a view now using someone else's account.
  async function request<T>(path: `/${string}`, memberOnly: boolean, options?: WebsiteReadOptions, body?: string) {
    const before = session.getState();
    if ((memberOnly || before) && before?.user.scope !== "shop") {
      throw new ApiRequestError("api", "unauthorized", "Sign in required.", 401);
    }
    const data = await apiFetch<T>(path, {
      cache: "no-store", credentials: "omit", signal: options?.signal,
      ...(body && { method: "POST", body })
    });
    const after = session.getState();
    if ((before || after) && !sameSession(after, before)) {
      throw new ApiRequestError("api", "session_changed", "Your session changed. Please refresh the page.", 401);
    }
    return data;
  }

  async function access(options?: WebsiteReadOptions): Promise<MemberAccess> {
    const data = await request<MemberAccess>("/auth/access", true, options);
    if (typeof data?.suspended !== "boolean" || !strings(data.roles) || !strings(data.permissions) ||
        (data.identityId !== undefined && (typeof data.identityId !== "string" || !identityId.test(data.identityId))) ||
        (data.suspended && (data.roles.length || data.permissions.length || data.identityId))) unreadable();
    return data;
  }

  async function resource(key: string, options?: WebsiteReadOptions): Promise<MemberResource> {
    if (typeof key !== "string" || key.length > 128 || !/^[a-z][a-z0-9]*([.:-][a-z0-9]+)*$/.test(key)) {
      throw new TypeError("Use a valid member resource key.");
    }
    const data = await request<MemberResource>(`/auth/resources/${encodeURIComponent(key)}`, true, options);
    if (data?.key !== key || !Object.hasOwn(data, "content")) unreadable();
    return data;
  }

  async function live(key: string, options?: WebsiteReadOptions, action?: "reserve" | "release", reservation?: Reservation): Promise<LiveData> {
    if (typeof key !== "string" || key.length > 80 || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(key)) {
      throw new TypeError("Use a valid live data key.");
    }
    let body: string | undefined;
    if (action) {
      const { requestId, quantity } = reservation ?? {};
      if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) ||
          typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) {
        throw new TypeError("Provide a version 4 UUID and a positive whole quantity for this reservation.");
      }
      body = JSON.stringify({ action, requestId, quantity });
    }
    const data = await request<LiveData>(`/site/live/${key}`, Boolean(action), options, body);
    if (data?.key !== key || !Object.hasOwn(data, "value") || !Number.isSafeInteger(data.version) || data.version < 0 ||
        (data.available !== null && (!Number.isSafeInteger(data.available) || data.available < 0))) unreadable();
    return data;
  }

  return {
    membership: { access, resource },
    live: {
      read: (key: string, options?: WebsiteReadOptions) => live(key, options),
      reserve: (key: string, input: Reservation, options?: WebsiteReadOptions) => live(key, options, "reserve", input),
      release: (key: string, input: Reservation, options?: WebsiteReadOptions) => live(key, options, "release", input)
    }
  };
}
