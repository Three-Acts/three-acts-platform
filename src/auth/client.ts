import { ApiRequestError } from "../transport/api-client.js";
import { authApiPaths, type AccountResponse, type SessionResponse, type SignInRequest, type SignInResponse, type SignUpRequest, type SignUpResponse, type UpdateAccountRequest } from "./api-contract.js";
import type { AuthScope, AuthUser, Session, SignInCredentials, SignUpInput } from "./models.js";
import { refreshAccountName, sameSession, type SessionStore } from "./session-store.js";

/**
 * The shape every app's `apiFetch` already has (see
 * `@three-acts/utils`'s `createApiClient`). This client never attaches an
 * `Authorization` header itself — see `CreateAuthClientOptions.apiFetch`.
 */
export type ApiFetch = <TData>(path: `/${string}`, init?: RequestInit) => Promise<TData>;

/** A delayed PUT is a snapshot of the account at commit time. A second tab
 * can have saved a new name before that response reaches this tab. */
export async function saveAccountProfile(store: SessionStore, apiFetch: ApiFetch, input: UpdateAccountRequest): Promise<AccountResponse> {
  const captured = store.getState();
  const changed = () => new ApiRequestError("api", "session_changed", "Your session changed. Check your profile before trying again.", 401);
  if (!captured || captured.user.scope !== "shop") throw changed();
  const response = await apiFetch<AccountResponse>(authApiPaths.account(), { method: "PUT", body: JSON.stringify(input) });
  const current = store.getState();
  if (!current || !sameSession(current, captured) || current.user.customerId !== response.customer.id) throw changed();
  if (!Object.hasOwn(input, "name") && current.user.name !== captured.user.name) {
    // A partial write can never replace a newer display name.
    return { customer: { ...response.customer, name: current.user.name } };
  }
  // Both tabs wrote a name. Resolve commit order at the same account route,
  // without sending another write or switching bearers.
  const result = current.user.name !== captured.user.name && current.user.name !== response.customer.name
    ? await apiFetch<AccountResponse>(authApiPaths.account(), { cache: "no-store" }) : response;
  if (!refreshAccountName(store, current, result.customer)) throw changed();
  return result;
}

export type AuthClient = {
  signIn(credentials: SignInCredentials): Promise<AuthUser>;
  signUp(input: SignUpInput): Promise<AuthUser>;
  resetPassword(token: string, password: string): Promise<void>;
  /** Clears the stored session before returning, then tells the API. The
   *  promise settles when the API answers, or after a short wait. */
  signOut(): Promise<void>;
  /** Returns the cached user (if the stored session isn't expired) without
   *  waiting on the network, then revalidates against the API in the
   *  background and clears the store if the API no longer recognizes it. */
  restore(): Promise<AuthUser | null>;
  getAccessToken(): string | null;
  getUser(): AuthUser | null;
  /** The full stored session (token + user + expiry), for consumers (e.g.
   *  the React layer) that need more than just the user. */
  getSession(): Session | null;
  subscribe(listener: () => void): () => void;
};

export type CreateAuthClientOptions = {
  /**
   * The caller's shared `apiFetch` (from `@three-acts/utils`'s
   * `createApiClient`). It must already be configured to attach the bearer
   * token this client's session produces, i.e.
   * `createApiClient({ getAuthToken: () => store.getToken() })` — this
   * client relies entirely on that wiring for authenticated requests
   * (`session`, `signOut`) and never sets `Authorization` itself.
   */
  apiFetch: ApiFetch;
  store: SessionStore;
  scope: AuthScope;
};

function friendlyMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) return "Incorrect email or password.";
    if (error.status === 409 && error.code === "conflict") return "An account with this email already exists.";
    return error.message;
  }

  return error instanceof Error ? error.message : "Something went wrong.";
}

/** How long `signOut` waits for the server once the device is already signed out. */
const SIGN_OUT_WAIT_MS = 2_000;

/**
 * Builds an `AuthClient` bound to one `AuthScope` ("shop" or "cms"). Shared
 * by the web app and the CMS so sign-in/sign-up/sign-out/session-restore
 * behave identically everywhere; only the `scope` and the injected
 * `apiFetch`/`store` differ.
 */
export function createAuthClient(options: CreateAuthClientOptions): AuthClient {
  const { apiFetch, store, scope } = options;
  let restoring: Session | undefined;

  async function signIn(credentials: SignInCredentials): Promise<AuthUser> {
    try {
      const body: SignInRequest = { ...credentials, scope };
      const session = await apiFetch<SignInResponse>(authApiPaths.signIn(), {
        method: "POST",
        body: JSON.stringify(body)
      });
      store.set(session);
      return session.user;
    } catch (error) {
      if (error instanceof ApiRequestError) throw new ApiRequestError(error.kind, error.code, friendlyMessage(error), error.status, error.details);
      throw new Error(friendlyMessage(error));
    }
  }

  async function signUp(input: SignUpInput): Promise<AuthUser> {
    try {
      const body: SignUpRequest = input;
      const session = await apiFetch<SignUpResponse>(authApiPaths.signUp(), {
        method: "POST",
        body: JSON.stringify(body)
      });
      store.set(session);
      return session.user;
    } catch (error) {
      if (error instanceof ApiRequestError) throw new ApiRequestError(error.kind, error.code, friendlyMessage(error), error.status, error.details);
      throw new Error(friendlyMessage(error));
    }
  }

  async function resetPassword(token: string, password: string) {
    const previous = store.getState();
    await apiFetch<{ updated: true }>(authApiPaths.resetPassword(), {
      method: "POST", body: JSON.stringify({ token, password })
    });
    if (sameSession(store.getState(), previous)) store.set(null);
  }

  async function signOut(): Promise<void> {
    const token = store.getToken();
    // The device is cleared below, so this request carries its own copy of the
    // bearer. `keepalive` lets it finish if the page is closed or left.
    const told = apiFetch(authApiPaths.signOut(), {
      method: "POST", keepalive: true, ...(token && { headers: { Authorization: `Bearer ${token}` } })
    }).catch(() => {
      // Best-effort: offline, API down or an expired token still signs out here.
    });
    // Never touch the store after this: a reply can arrive after a newer sign-in.
    store.set(null);

    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([told, new Promise<void>((resolve) => { timer = setTimeout(resolve, SIGN_OUT_WAIT_MS); })]);
    clearTimeout(timer);
  }

  async function restore(): Promise<AuthUser | null> {
    const session = store.getState();
    if (!session) return null;
    if (restoring === session) return session.user;
    restoring = session;

    // Revalidate in the background; callers get the cached user immediately
    // instead of waiting on this round trip.
    void apiFetch<SessionResponse>(authApiPaths.session(), { method: "GET" })
      .then((response) => {
        if (!response.user && sameSession(store.getState(), session)) {
          store.set(null);
        }
      })
      .catch(() => {
        // Transient network failure: keep the cached session rather than
        // signing the user out.
      })
      .finally(() => {
        if (restoring === session) restoring = undefined;
      });

    return session.user;
  }

  function getAccessToken(): string | null {
    return store.getToken();
  }

  function getUser(): AuthUser | null {
    return store.getState()?.user ?? null;
  }

  function getSession(): Session | null {
    return store.getState();
  }

  function subscribe(listener: () => void): () => void {
    return store.subscribe(listener);
  }

  return { signIn, signUp, resetPassword, signOut, restore, getAccessToken, getUser, getSession, subscribe };
}
