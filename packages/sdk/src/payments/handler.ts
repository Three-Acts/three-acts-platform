import { createHash } from "node:crypto";
import {
  maxPaymentMessageBytes, paymentNoticePath, paymentSignatureHeader, signPaymentMessage, verifyPaymentMessage,
  websitePaymentPaths, type FindPaymentReply, type PaymentAccount, type PaymentDescription, type PaymentNotice,
  type PaymentReply, type WebsitePayment, type WebsitePaymentError, type WebsiteRefund
} from "../commerce/website-payments.js";
import { absoluteApiUrl, websiteHeaders } from "../scope.js";
import { isRecord } from "../transport/response.js";
import {
  InvalidWebhookError, PaymentProviderError, PaymentSetupError, type PaymentAdapter, type PaymentEnv, type Payments
} from "./adapter.js";

type Variables = Record<string, string | undefined>;
type HandlerOptions = { fetch?: typeof fetch; now?: () => number; log?: (message: string) => void; timeLimits?: Partial<typeof defaultLimits> };
type ErrorCode = WebsitePaymentError["error"]["code"];
type Action = "describe" | "start" | "retrieve" | "find";

const maxWebhookBytes = 256 * 1024;
/** Each is a little shorter than the API's own limit, so the API receives an answer instead of a lost connection. */
const defaultLimits = { body: 2_000, start: 13_000, retrieve: 8_000, find: 23_000, webhook: 10_000, notice: 25_000 };
const errorStatus: Record<ErrorCode, number> = {
  invalid_request: 400, invalid_signature: 401, account_changed: 409, payments_off: 503, provider_unavailable: 503
};
const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

/** An adapter broke its contract. The text is fixed here, so it is safe to log. */
class AdapterFault extends Error {}
class RequestError extends Error {
  constructor(readonly code: ErrorCode) { super(code); }
}

function variable(env: Variables, name: string) {
  return env[name]?.trim() || undefined;
}

/** How this website and the API recognise each other. */
function connect(env: Variables) {
  const secret = variable(env, "PAYMENT_SITE_SECRET");
  if (!secret || secret.length < 32) throw new PaymentSetupError("PAYMENT_SITE_SECRET");
  const workspace = variable(env, "PUBLIC_WORKSPACE") ?? "";
  const slug = variable(env, "PUBLIC_SITE") ?? "main";
  let headers: Headers;
  try {
    headers = websiteHeaders({ workspace, site: slug });
  } catch {
    throw new PaymentSetupError(workspace ? "PUBLIC_SITE" : "PUBLIC_WORKSPACE");
  }
  // PUBLIC_API_URL already ends in /api, as the notice path begins with it.
  const api = variable(env, "API_ORIGIN") ?? variable(env, "PUBLIC_API_URL")?.replace(/\/api\/*$/, "");
  try {
    return { secret, site: `${workspace}/${slug}`, headers, noticeUrl: absoluteApiUrl(api!.replace(/\/+$/, "") + paymentNoticePath) };
  } catch {
    throw new PaymentSetupError("API_ORIGIN");
  }
}

function configure(payments: Payments, env: Variables, site: string, secrets: Set<string>) {
  const access: PaymentEnv = {
    site,
    value: (name) => variable(env, name),
    secret(name) {
      if (/^(?:PUBLIC|VITE)_[A-Z0-9_]+$/.test(name)) {
        throw new AdapterFault(`${name} is copied into browser code. Replace the secret, and use a name without PUBLIC_ or VITE_.`);
      }
      const value = variable(env, name);
      if (!value) throw new PaymentSetupError(name);
      secrets.add(value);
      return value;
    }
  };
  const adapter = payments(access);
  const { provider, mode, fingerprint, methods, currencies } = adapter;
  const limits = Object.entries(currencies);
  const unusable = !/^[a-z][a-z0-9_-]{0,31}$/.test(provider) ? "provider"
    : mode !== "live" && mode !== "test" ? "mode"
      : typeof fingerprint !== "string" || !fingerprint ? "fingerprint"
        : !methods.length ? "methods"
          : !limits.length || !limits.every(([code, { min, max }]) => /^[a-z]{3}$/.test(code) && isAmount(min) && isAmount(max) && min <= max)
            ? "currencies" : undefined;
  if (unusable) throw new AdapterFault(`The adapter has an unusable "${unusable}".`);

  const setting = variable(env, "PAYMENT_MODE");
  if (mode === "test" && setting !== "test") {
    throw new AdapterFault("The payment keys are test keys. Set PAYMENT_MODE=test to allow them, or use live keys. Then redeploy.");
  }
  if (mode === "live" && setting !== undefined && setting !== "live") {
    throw new AdapterFault("The payment keys are live keys. Remove PAYMENT_MODE, then redeploy.");
  }
  const account: PaymentAccount = {
    provider, mode, fingerprint: createHash("sha256").update(`three-acts-payments:${provider}:${fingerprint}`).digest("hex")
  };
  return { adapter, account };
}

/** Adapters hold secrets, so an unknown error is named by its type and place, never by its message. */
function explain(error: unknown): string {
  if (error instanceof AdapterFault || error instanceof PaymentSetupError ||
      error instanceof PaymentProviderError || error instanceof InvalidWebhookError) return error.message;
  if (!(error instanceof Error)) return "The adapter failed.";
  const name = /^[A-Za-z]*Error$/.test(error.name) ? error.name : "Error";
  const place = error.stack?.replace(error.message, "").split("\n").find((line) => /^\s+at .+:\d+:\d+\)?$/.test(line));
  return `The adapter failed with ${name}${place ? ` ${place.trim()}` : ""}.`;
}

async function within<T>(limit: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new AdapterFault(`No answer within ${limit / 1000} seconds.`));
          controller.abort();
        }, limit);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Read the exact bytes, and stop as soon as there are too many. */
async function readBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new RequestError("invalid_request");
      }
      chunks.push(part.value);
    }
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function isAttemptId(value: unknown): value is string {
  return typeof value === "string" && uuidV4.test(value);
}

/** As long as the API can store. */
function isReference(value: unknown): value is string {
  return typeof value === "string" && /^[\x21-\x7e]{1,255}$/.test(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isSeconds(value: unknown): value is number {
  return isAmount(value) && value <= 9_999_999_999;
}

function webAddress(value: unknown, allowLoopback = false): string | undefined {
  if (typeof value !== "string" || /[\s\\]/.test(value)) return undefined;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url || url.username || url.password) return undefined;
  const loopback = allowLoopback && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "https:" || loopback ? url.href : undefined;
}

type Expected = { attemptId: string } & Partial<Pick<WebsitePayment, "reference" | "amountMinor" | "currency">>;

function checkPayment(value: unknown, expected: Expected): WebsitePayment {
  if (!isRecord(value)) throw new AdapterFault("The adapter returned no payment.");
  const { attemptId, reference, status, amountMinor, currency, redirectUrl } = value;
  const differs = (name: keyof Expected) => expected[name] !== undefined && value[name] !== expected[name];
  if (!isAttemptId(attemptId) || differs("attemptId")) throw new AdapterFault("The adapter returned a payment for another attempt.");
  if (!isReference(reference) || differs("reference")) throw new AdapterFault("The adapter returned another payment reference.");
  if (!isAmount(amountMinor) || differs("amountMinor")) throw new AdapterFault("The adapter returned another amount.");
  if (typeof currency !== "string" || !/^[a-z]{3}$/.test(currency) || differs("currency")) {
    throw new AdapterFault("The adapter returned another currency.");
  }
  if (status !== "pending" && status !== "paid" && status !== "failed" && status !== "expired") {
    throw new AdapterFault("The adapter returned an unknown payment status.");
  }
  const payment: WebsitePayment = { attemptId, reference, status, amountMinor, currency };
  if (status === "pending" && redirectUrl !== undefined) {
    payment.redirectUrl = webAddress(redirectUrl);
    if (!payment.redirectUrl) throw new AdapterFault("The adapter returned a payment page that is not a plain HTTPS address.");
  }
  return payment;
}

function checkRefund(value: unknown, reference: string, payment: WebsitePayment): WebsiteRefund {
  if (!isRecord(value) || value.reference !== reference) throw new AdapterFault("The adapter returned another refund.");
  const { amountMinor, status } = value;
  if (payment.status !== "paid" || !isAmount(amountMinor) || amountMinor > payment.amountMinor) {
    throw new AdapterFault("The adapter returned a refund that does not fit its payment.");
  }
  if (status !== "succeeded" && status !== "failed" && status !== "canceled") {
    throw new AdapterFault("The adapter returned an unknown refund status.");
  }
  return { reference, amountMinor, status };
}

function readNotice(value: unknown): PaymentNotice {
  if (!isRecord(value) || !isAttemptId(value.attemptId) || !isReference(value.reference) ||
      (value.refundReference !== undefined && !isReference(value.refundReference))) {
    throw new AdapterFault("The adapter did not say which payment the webhook is about.");
  }
  const { attemptId, reference, refundReference } = value;
  return { attemptId, reference, ...(refundReference === undefined ? {} : { refundReference }) };
}

function containsSecret(text: string, secrets: Set<string>): boolean {
  const decoded = text.replace(/(?:%[\da-f]{2})+/gi, (part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  return [...secrets].some((secret) => secret.length >= 8 && (text.includes(secret) || decoded.includes(secret)));
}

function send(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
}

function refuse(code: ErrorCode, status = errorStatus[code]) {
  return send(status, JSON.stringify({ error: { code } } satisfies WebsitePaymentError));
}

/**
 * Serves `/api/payments/*` on a website. It holds whatever the adapter does:
 * only the API can ask, replies are signed, a payment must match its request,
 * and a webhook can only ask the API to look at a payment.
 */
export function createPaymentsHandler(
  payments: Payments | undefined, env: Variables,
  { fetch: request = fetch, now = Date.now, log = console.error, timeLimits }: HandlerOptions = {}
): (request: Request) => Promise<Response> {
  const limits = { ...defaultLimits, ...timeLimits };
  const secrets = new Set<string>();
  let connection: ReturnType<typeof connect> | undefined;
  let ready: ReturnType<typeof configure> | undefined;
  let problem: string | undefined;
  try {
    connection = connect(env);
    secrets.add(connection.secret);
    if (payments) ready = configure(payments, env, connection.site, secrets);
  } catch (error) {
    if (payments) problem = explain(error);
  }

  function report(action: string, message: string) {
    log(`[payments] ${action}: ${message}`);
  }

  async function answer(
    action: Action, { adapter, account }: NonNullable<typeof ready>, body: string
  ): Promise<PaymentDescription | PaymentReply | FindPaymentReply> {
    if (action === "describe") return { ...account, methods: adapter.methods, currencies: adapter.currencies };
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      throw new RequestError("invalid_request");
    }
    if (!isRecord(input) || !isAttemptId(input.attemptId)) throw new RequestError("invalid_request");
    const { attemptId } = input;

    if (action === "start") {
      const { amountMinor, currency, email, expiresAt } = input;
      const requested = input.account;
      if (!isRecord(requested)) throw new RequestError("invalid_request");
      if (requested.provider !== account.provider || requested.mode !== account.mode || requested.fingerprint !== account.fingerprint) {
        throw new RequestError("account_changed");
      }
      const range = typeof currency === "string" && Object.hasOwn(adapter.currencies, currency) ? adapter.currencies[currency] : undefined;
      const paymentMethod = adapter.methods.find((method) => method === input.paymentMethod);
      const successUrl = webAddress(input.successUrl, account.mode === "test");
      const cancelUrl = webAddress(input.cancelUrl, account.mode === "test");
      if (typeof currency !== "string" || !range || !isAmount(amountMinor) || amountMinor < range.min || amountMinor > range.max ||
          !paymentMethod || typeof email !== "string" || !successUrl || !cancelUrl || !isSeconds(expiresAt) || expiresAt * 1000 <= now()) {
        throw new RequestError("invalid_request");
      }
      const started = await within(limits.start, (signal) =>
        adapter.start({ attemptId, amountMinor, currency, paymentMethod, email, successUrl, cancelUrl, expiresAt }, signal));
      const payment = checkPayment(started, { attemptId, amountMinor, currency });
      if (payment.status === "pending" && !payment.redirectUrl) throw new AdapterFault("The adapter returned no payment page.");
      return { account, payment };
    }

    if (action === "retrieve") {
      const { reference, refundReference } = input;
      if (!isReference(reference) || (refundReference !== undefined && !isReference(refundReference))) throw new RequestError("invalid_request");
      const found: unknown = await within(limits.retrieve, (signal) =>
        adapter.retrieve({ attemptId, reference, ...(refundReference === undefined ? {} : { refundReference }) }, signal));
      if (!isRecord(found)) throw new AdapterFault("The adapter returned no payment.");
      const payment = checkPayment(found.payment, { attemptId, reference });
      if (refundReference === undefined || found.refund === undefined) return { account, payment };
      return { account, payment, refund: checkRefund(found.refund, refundReference, payment) };
    }

    const { createdAfter, createdBefore } = input;
    if (!isSeconds(createdAfter) || !isSeconds(createdBefore) || createdAfter > createdBefore) throw new RequestError("invalid_request");
    const payment = await within(limits.find, (signal) => adapter.find({ attemptId, createdAfter, createdBefore }, signal));
    return { account, payment: payment === null ? null : checkPayment(payment, { attemptId }) };
  }

  async function serveApi(action: Action, incoming: Request, { secret, site }: NonNullable<typeof connection>) {
    let body: string;
    try {
      const bytes = await within(limits.body, () => readBody(incoming, maxPaymentMessageBytes));
      body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return refuse("invalid_request");
    }
    const signature = incoming.headers.get(paymentSignatureHeader);
    if (!signature || !await verifyPaymentMessage(secret, { kind: "api", path: websitePaymentPaths[action], site, body }, signature, now())) {
      if (signature) report(action, "The signature did not match. Check PAYMENT_SITE_SECRET, PUBLIC_WORKSPACE and PUBLIC_SITE.");
      return refuse("invalid_signature");
    }

    let status = 200;
    let reply: string;
    try {
      if (!ready) throw new RequestError("payments_off");
      reply = JSON.stringify(await answer(action, ready, body));
      if (containsSecret(reply, secrets)) throw new AdapterFault("The adapter put a secret in its reply.");
    } catch (error) {
      const code = error instanceof RequestError ? error.code : "provider_unavailable";
      if (code === "payments_off") {
        if (problem) report(action, problem);
      } else {
        report(action, error instanceof RequestError ? `Refused with "${code}".` : explain(error));
      }
      status = errorStatus[code];
      reply = JSON.stringify({ error: { code } } satisfies WebsitePaymentError);
    }
    return send(status, reply, {
      [paymentSignatureHeader]: await signPaymentMessage(secret, { kind: "reply", request: signature, status, site, body: reply }, now())
    });
  }

  async function serveWebhook(incoming: Request, { secret, site, headers, noticeUrl }: NonNullable<typeof connection>) {
    if (!ready) {
      if (problem) report("webhook", problem);
      return refuse("payments_off");
    }
    const { adapter } = ready;
    try {
      const body = await within(limits.body, () => readBody(incoming, maxWebhookBytes));
      const event = await within(limits.webhook, (signal) => adapter.webhook({ body, headers: incoming.headers }, signal));
      if (event === null) return send(200, "{}");

      const notice = JSON.stringify(readNotice(event));
      const signed = new Headers(headers);
      signed.set("Content-Type", "application/json");
      signed.set(paymentSignatureHeader, await signPaymentMessage(secret, { kind: "website", path: paymentNoticePath, site, body: notice }, now()));
      const status = await within(limits.notice, async (signal) => {
        const response = await request(noticeUrl, { method: "POST", headers: signed, body: notice, redirect: "error", signal });
        void response.body?.cancel().catch(() => undefined);
        return response.status;
      }).catch(() => undefined);
      // The provider sends the webhook again unless the API has accepted the notice.
      if (status !== undefined && status >= 200 && status < 300) return send(200, "{}");
      report("webhook", status ? `The API answered the notice with HTTP ${status}.` : "The API could not be reached.");
      return refuse("provider_unavailable");
    } catch (error) {
      if (error instanceof RequestError) {
        report("webhook", "The webhook was too large.");
        return refuse(error.code);
      }
      report("webhook", explain(error));
      return error instanceof InvalidWebhookError ? refuse("invalid_signature", 400) : refuse("provider_unavailable");
    }
  }

  return async function handlePayments(incoming) {
    const { pathname, searchParams } = new URL(incoming.url, "https://website.invalid");
    const names = Object.keys(websitePaymentPaths) as (keyof typeof websitePaymentPaths)[];
    // Vercel also passes the last part of the path as a query value, named after api/payments/[action].ts.
    const action = names.find((name) => websitePaymentPaths[name] === pathname.replace(/\/$/, "")) ??
      names.find((name) => name === searchParams.get("action"));
    if (!action) return refuse("invalid_request", 404);
    if (incoming.method !== "POST") return refuse("invalid_request", 405);
    if (!connection) {
      if (problem) report(action, problem);
      return refuse("payments_off");
    }
    return action === "webhook" ? serveWebhook(incoming, connection) : serveApi(action, incoming, connection);
  };
}
