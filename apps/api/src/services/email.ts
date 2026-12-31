import { ApiError } from "./http.js";
import { currentSite } from "./workspaces.js";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  /** The site's name, shown as the sender's when nobody chose another for the site. */
  fromName?: string;
  idempotencyKey?: string;
  /** Extra headers of the email itself. Never put anything a visitor typed in one. */
  headers?: Record<string, string>;
};

export class EmailDeliveryError extends Error {
  /** `accepted` says that the provider already took an earlier email with the same idempotency key. */
  constructor(message: string, readonly accepted = false) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);

/**
 * Sends through `EMAIL_PROVIDER`. Only Resend is wired today (`RESEND_API_KEY`,
 * `EMAIL_FROM`). Returns `unconfigured` when no provider is set, so each
 * caller decides what that means (the agency hands over a link; site account
 * emails are simply not sent). A provider that is set but broken throws.
 *
 * This is the agency's own sender, for invitations and editor accounts. Email
 * from a client's site goes through `sendSiteEmail`.
 */
export async function sendEmail(
  message: EmailMessage, timeoutMs = 10_000, from = process.env.EMAIL_FROM?.trim()
): Promise<"email" | "unconfigured"> {
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (!provider) return "unconfigured";
  if (provider !== "resend") throw new ApiError(503, "email_unconfigured", `EMAIL_PROVIDER "${provider}" isn't supported. Use resend.`);

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey || !from) throw new ApiError(503, "email_unconfigured", "Set RESEND_API_KEY and EMAIL_FROM to send email.");
  return deliver(message, { apiKey, from }, timeoutMs);
}

/** Whether `sendSiteEmail` would try to send. */
export function siteEmailConfigured(): boolean {
  return Boolean(process.env.EMAIL_PROVIDER?.trim());
}

/** `"Cedar Shop" <orders@example.com>`. The name can hold anything a person typed. */
function named(name: string, from: string): string {
  const shown = name.replace(/["\\<>\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return shown ? `"${shown}" <${/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from}>` : from;
}

/** Sends on behalf of the current site through the agency's account, under the sender saved for the site when there is one. */
export async function sendSiteEmail(message: EmailMessage, timeoutMs = 10_000): Promise<"email" | "unconfigured"> {
  const sender = currentSite()?.config?.email;
  const from = sender?.from ?? process.env.EMAIL_FROM?.trim();
  // The agency's own name would mean nothing to a shop's buyer.
  const shown = from && message.fromName && !(sender && from.includes("<")) ? named(message.fromName, from) : from;
  return sendEmail(sender ? { ...message, replyTo: message.replyTo ?? sender.replyTo } : message, timeoutMs, shown);
}

async function deliver(message: EmailMessage, { apiKey, from }: { apiKey: string; from: string }, timeoutMs: number): Promise<"email"> {
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
        ...(message.idempotencyKey && { "Idempotency-Key": message.idempotencyKey }) },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.headers ? { headers: message.headers } : {})
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    throw new EmailDeliveryError(`Resend request failed: ${(error as Error).message}`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // The key belongs to an email that was sent with other wording, before its answer got lost.
    const accepted = response.status === 409 && detail.includes("invalid_idempotent_request");
    throw new EmailDeliveryError(`Resend answered ${response.status}: ${detail.slice(0, 200)}`, accepted);
  }
  return "email";
}
