import { ApiRequestError } from "@three-acts/sdk";

/**
 * Lets someone give Source's own Google account access to an Analytics property.
 * Google's own form often refuses a service account's address, and its API doesn't.
 * Everything happens between this browser and Google: the permission lasts an hour and is never stored or sent to Source's API.
 */

const SCRIPT = "https://accounts.google.com/gsi/client";
const ADMIN = "https://analyticsadmin.googleapis.com/v1alpha";
const SCOPES = ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/analytics.manage.users"];
const EDITOR = "predefinedRoles/editor";
const TIMEOUT_MS = 20_000;

type TokenAnswer = { access_token?: string; scope?: string; error?: string };
type GoogleSignIn = {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    prompt: string;
    callback: (answer: TokenAnswer) => void;
    error_callback: (error: { type?: string }) => void;
  }): { requestAccessToken(): void };
};

export type GoogleProperty = { id: string; name: string; account: string };

const signIn = () => (window as { google?: { accounts?: { oauth2?: GoogleSignIn } } }).google?.accounts?.oauth2;
const refused = (status: number, message: string) => new ApiRequestError("api", "google_refused", message, status);
const unreachable = (cause?: unknown) => new ApiRequestError("network", "network_error", "Google couldn’t be reached.", undefined, undefined, { cause });

let script: Promise<void> | undefined;

/** Loaded before the button is pressed: a browser blocks a window that opens too long after the press. */
export function loadGoogle(): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      tag.remove();
      script = undefined;
      reject(unreachable());
    };
    document.head.append(tag);
  });
  return script;
}

/** Opens Google's window. Answers nothing when the person closes it or says no. */
export async function askGoogle(clientId: string): Promise<string | undefined> {
  await loadGoogle();
  return new Promise((resolve, reject) => {
    const google = signIn();
    if (!google) return reject(unreachable());
    google.initTokenClient({
      client_id: clientId,
      scope: SCOPES.join(" "),
      // People who look after websites often have several Google accounts.
      prompt: "select_account",
      callback: ({ access_token, error, scope = "" }) => {
        if (error === "access_denied") return resolve(undefined);
        if (error || !access_token) return reject(unreachable(error));
        // Google lets people untick each permission.
        if (!SCOPES.every((wanted) => scope.split(" ").includes(wanted))) return reject(refused(403, "Tick both permissions in Google’s window."));
        resolve(access_token);
      },
      error_callback: ({ type }) => type === "popup_closed" ? resolve(undefined)
        : reject(type === "popup_failed_to_open" ? refused(400, "Your browser blocked Google’s window. Allow pop-ups for Source.") : unreachable(type))
    }).requestAccessToken();
  });
}

async function call<T>(token: string, path: string, method = "GET", body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ADMIN}/${path}`, {
      method, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) })
    });
  } catch (reason) {
    throw unreachable(reason);
  }
  if (response.status === 401) throw refused(401, "Google’s permission ran out. Connect with Google again.");
  if (response.status === 403) throw refused(403, "This Google account isn’t an Administrator there.");
  if (!response.ok) throw unreachable(response.status);
  return response.json().catch((reason) => { throw unreachable(reason); }) as Promise<T>;
}

async function all<T>(token: string, path: string, key: string, pageSize: number): Promise<T[]> {
  const found: T[] = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: String(pageSize), ...(pageToken && { pageToken }) });
    const page = await call<Record<string, unknown>>(token, `${path}?${query}`);
    found.push(...(page[key] as T[] | undefined) ?? []);
    pageToken = (page.nextPageToken as string | undefined) ?? "";
  } while (pageToken);
  return found;
}

type AccountSummary = { displayName?: string; propertySummaries?: Array<{ property?: string; displayName?: string }> };

export async function googleProperties(token: string): Promise<GoogleProperty[]> {
  const accounts = await all<AccountSummary>(token, "accountSummaries", "accountSummaries", 200);
  return accounts.flatMap(({ displayName: account = "", propertySummaries = [] }) => propertySummaries.flatMap(({ displayName, property }) => {
    const id = property?.replace("properties/", "");
    return id ? [{ id, name: displayName || id, account }] : [];
  }));
}

/** Gives `address` the Editor role, which annotations need. Someone with more than that keeps it. */
export async function giveAccess(token: string, propertyId: string, address: string): Promise<void> {
  const path = `properties/${propertyId}/accessBindings`;
  const people = await all<{ name: string; user?: string; roles?: string[] }>(token, path, "accessBindings", 500);
  const known = people.find(({ user }) => user?.toLowerCase() === address.toLowerCase());
  const roles = known?.roles ?? [];
  if (roles.includes(EDITOR) || roles.includes("predefinedRoles/admin")) return;
  if (!known) return void await call(token, path, "POST", { user: address, roles: [EDITOR] });
  // Limits on cost or revenue data are roles too, and stay.
  const limits = roles.filter((role) => role.includes("/no-"));
  await call(token, known.name, "PATCH", { user: address, roles: [EDITOR, ...limits] });
}
