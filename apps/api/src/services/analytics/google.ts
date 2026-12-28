import { createSign } from "node:crypto";
import { ApiError } from "../http.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REPORT_URL = "https://analyticsdata.googleapis.com/v1beta/properties";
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
  if (status === 403 || status === 404) return new ApiError(502, "analytics_no_access", "Google Analytics refused access to this website’s reports.");
  return unavailable();
}

async function post<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    console.error(`[analytics] ${new URL(url).hostname} answered ${response.status}.`);
    if (response.status === 401) token = undefined;
    throw refusal(url, response.status);
  }
  return response.json().catch(() => { throw unavailable(); }) as Promise<T>;
}

let token: { key: string; value: Promise<string>; until: number } | undefined;

function accessToken(account: Account): Promise<string> {
  const key = account.client_email + account.private_key;
  if (token?.key === key && token.until > Date.now()) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: account.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: TOKEN_URL, iat: now, exp: now + 3600
  })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(claims).sign(account.private_key, "base64url");
  } catch {
    throw notConnected();
  }
  const value = post<{ access_token?: string }>(TOKEN_URL, {
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claims}.${signature}` })
  }).then(({ access_token }) => access_token || Promise.reject(unavailable()));
  const issued = token = { key, value, until: Date.now() + 50 * 60_000 };
  value.catch(() => { if (token === issued) token = undefined; });
  return value;
}

export type GoogleReport = {
  rowCount?: number;
  rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
};

/** Up to five reports in one request, which Google answers in order. */
export async function runReports(propertyId: string, requests: object[]): Promise<GoogleReport[]> {
  const account = serviceAccount();
  if (!account) throw notConnected();
  const { reports } = await post<{ reports?: GoogleReport[] }>(`${REPORT_URL}/${propertyId}:batchRunReports`, {
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken(account)}` },
    body: JSON.stringify({ requests })
  });
  if (reports?.length !== requests.length) throw unavailable();
  return reports;
}
