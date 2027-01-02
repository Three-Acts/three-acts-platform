import { createSign } from "node:crypto";
import { ApiError } from "../http.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REPORT_URL = "https://analyticsdata.googleapis.com/v1beta/properties";
const ADMIN_URL = "https://analyticsadmin.googleapis.com/v1alpha/properties";
const READ = "https://www.googleapis.com/auth/analytics.readonly";
/** Asked for only when someone changes an annotation. */
const EDIT = "https://www.googleapis.com/auth/analytics.edit";
const TIMEOUT_MS = 10_000;

type Account = { client_email: string; private_key: string };

/** The account reads every property it was given access to, so its key never leaves the API. */
export function serviceAccount(): Account | undefined {
  try {
    const { client_email, private_key } = JSON.parse(process.env.GA4_SERVICE_ACCOUNT ?? "") as Partial<Account>;
    if (typeof client_email === "string" && typeof private_key === "string") return { client_email, private_key };
  } catch {
    // Reported as not connected.
  }
}

export const notConnected = () => new ApiError(503, "analytics_not_connected", "This website isn’t connected to its reports yet.");
const unavailable = () => new ApiError(502, "analytics_unavailable", "Google Analytics didn’t answer. Try again in a minute.");

/** Google's own message can name accounts and properties, so only its kind is passed on. */
function refusal(url: string, status: number): ApiError {
  // A key that was replaced or removed stays refused until someone updates it.
  if (url === TOKEN_URL && (status === 400 || status === 401)) return notConnected();
  if (status === 429) return new ApiError(429, "analytics_busy", "Google Analytics has had too many requests for this website. Try again in an hour.");
  if (url.startsWith(ADMIN_URL)) {
    if (status === 400) return new ApiError(400, "validation_error", "Google Analytics didn’t accept this annotation.");
    if (status === 404 && /reportingDataAnnotations\/\d/.test(url)) return new ApiError(404, "not_found", "This annotation was already deleted.");
  }
  if (status === 403 || status === 404) return new ApiError(502, "analytics_no_access", "Google Analytics refused access to this website’s reports.");
  return unavailable();
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    console.error(`[analytics] ${new URL(url).hostname} answered ${response.status}.`);
    if (response.status === 401) tokens.clear();
    throw refusal(url, response.status);
  }
  return response.json().catch(() => { throw unavailable(); }) as Promise<T>;
}

const tokens = new Map<string, { key: string; value: Promise<string>; until: number }>();

function accessToken(account: Account, scope: string): Promise<string> {
  const key = account.client_email + account.private_key;
  const token = tokens.get(scope);
  if (token?.key === key && token.until > Date.now()) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: account.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600
  })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(claims).sign(account.private_key, "base64url");
  } catch {
    throw notConnected();
  }
  const value = send<{ access_token?: string }>(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claims}.${signature}` })
  }).then(({ access_token }) => access_token || Promise.reject(unavailable()));
  const issued = { key, value, until: Date.now() + 50 * 60_000 };
  tokens.set(scope, issued);
  value.catch(() => { if (tokens.get(scope) === issued) tokens.delete(scope); });
  return value;
}

export type GoogleReport = {
  rowCount?: number;
  /** The property's own, such as Europe/Paris. Its days start and end there. */
  metadata?: { timeZone?: string };
  rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
};

async function call<T>(url: string, method: string, scope: string, body?: object): Promise<T> {
  const account = serviceAccount();
  if (!account) throw notConnected();
  return send<T>(url, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken(account, scope)}` },
    ...(body && { body: JSON.stringify(body) })
  });
}

/** Up to five reports in one request, which Google answers in order. */
export async function runReports(propertyId: string, requests: object[]): Promise<GoogleReport[]> {
  const { reports } = await call<{ reports?: GoogleReport[] }>(`${REPORT_URL}/${propertyId}:batchRunReports`, "POST", READ, { requests });
  if (reports?.length !== requests.length) throw unavailable();
  return reports;
}

/** The name it has in Google Analytics. */
export const propertyName = async (propertyId: string) => (await call<{ displayName?: string }>(`${ADMIN_URL}/${propertyId}`, "GET", READ)).displayName ?? "";

type GoogleDate = { year?: number; month?: number; day?: number };
export type GoogleAnnotation = {
  name?: string;
  title?: string;
  description?: string;
  color?: string;
  systemGenerated?: boolean;
  annotationDate?: GoogleDate;
  annotationDateRange?: { startDate?: GoogleDate; endDate?: GoogleDate };
};

const annotationsUrl = (propertyId: string) => `${ADMIN_URL}/${propertyId}/reportingDataAnnotations`;

/** A property holds at most 1,000 annotations. */
export async function listAnnotations(propertyId: string): Promise<GoogleAnnotation[]> {
  const found: GoogleAnnotation[] = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: "200", ...(pageToken && { pageToken }) });
    const page = await call<{ reportingDataAnnotations?: GoogleAnnotation[]; nextPageToken?: string }>(`${annotationsUrl(propertyId)}?${query}`, "GET", READ);
    found.push(...page.reportingDataAnnotations ?? []);
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && found.length < 2000);
  return found;
}

/** Google refuses a change when the account can only read the property. */
async function change<T>(url: string, method: string, body?: object): Promise<T> {
  try {
    return await call<T>(url, method, EDIT, body);
  } catch (error) {
    if (error instanceof ApiError && error.code === "analytics_no_access") {
      throw new ApiError(502, "analytics_read_only", "Google Analytics refused the change. Source’s account needs the Editor role there.");
    }
    throw error;
  }
}

export const createAnnotation = (propertyId: string, annotation: GoogleAnnotation) =>
  change<GoogleAnnotation>(annotationsUrl(propertyId), "POST", annotation);
export const patchAnnotation = (propertyId: string, id: string, annotation: GoogleAnnotation) =>
  change<GoogleAnnotation>(`${annotationsUrl(propertyId)}/${id}?${new URLSearchParams({ updateMask: Object.keys(annotation).join(",") })}`, "PATCH", annotation);
export const deleteAnnotation = (propertyId: string, id: string) => change<object>(`${annotationsUrl(propertyId)}/${id}`, "DELETE");
