import { escapeHtml, sendSiteEmail, siteEmailConfigured } from "../email.js";
import { currentSite } from "../workspaces.js";
import type { CmsRecord } from "../../domains/cms-schema/index.js";
import { consumeSiteBudget } from "../request-limit.js";
import { answersEmail, limitEmail, personOf } from "./emails.js";
import { inboxAddress } from "./inbox-address.js";
import { holdEmail, sendWaitingLater } from "./waiting-emails.js";

/** One attempt, only after a durable insert. The shared unread badge survives mail failure. */
export async function notifyResponder(email: string, recordId: string): Promise<void> {
  try {
    const address = await inboxAddress(email);
    if (!address) return;
    const url = address + encodeURIComponent(recordId);
    const result = await sendSiteEmail({
      to: email,
      subject: "New form submission",
      text: `Sign in to read the submission: ${url}`,
      html: `<p><a href="${escapeHtml(url)}">Sign in to read the submission</a></p>`
    });
    if (result === "email") return;
  } catch {
    // Provider details may contain recipient data.
  }
  console.warn("[forms] Could not send the link. The submission remains unread.");
}

/** Submissions per website that get an email of their own in 10 minutes, whatever the number of recipients. The rest share one. */
const NOTIFICATION_BUDGET = 100;

/**
 * Emails the addresses chosen in Source, after a durable insert. Each gets the
 * full answers, whether or not they use Source: the site's administrators
 * chose them. The link is only for someone who can open the inbox. Past the limit, and where an email fails, the
 * submission waits for a summary. The unread entry remains if nothing can be sent.
 */
export async function notifyRecipients(recipients: string[], recordId: string, values: Partial<CmsRecord["values"]>): Promise<void> {
  if (!recipients.length) return;
  if (!siteEmailConfigured()) {
    console.warn("[forms] Email isn't set up. The submission remains unread.");
    return;
  }
  const site = currentSite()?.name ?? "Your website";
  let missed = recipients;
  try {
    if (await consumeSiteBudget("forms-email", "site", "*", NOTIFICATION_BUDGET)) {
      const person = personOf(recordId, values);
      const results = await Promise.allSettled(recipients.map(async (to) => {
        const address = await inboxAddress(to);
        return sendSiteEmail({ to, ...answersEmail(site, person, address && address + encodeURIComponent(recordId)) });
      }));
      missed = recipients.filter((_, index) => results[index].status === "rejected");
    }
  } catch {
    // Provider details may contain recipient data or answers.
  }
  if (!missed.length) {
    sendWaitingLater();
    return;
  }
  try {
    await holdEmail(recordId, missed);
  } catch {
    console.warn("[forms] The submission can't wait for a summary email. It remains unread.");
    await Promise.allSettled(missed.map(async (to) => {
      if (await consumeSiteBudget("forms-email-limit", "recipient", to, 1)) await sendSiteEmail({ to, ...limitEmail(site) });
    }));
  }
}
