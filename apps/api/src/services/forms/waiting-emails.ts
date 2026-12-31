import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { waitUntil } from "@vercel/functions";
import type { CmsRecord } from "../../domains/cms-schema/index.js";
import { sendSiteEmail } from "../email.js";
import { ApiError } from "../http.js";
import { eachSite } from "../site-worker.js";
import { currentSite, requestScope, sharedCms, withWorkspace } from "../workspaces.js";
import { noticeEmail, personOf, summaryEmails, type Mail, type Person } from "./emails.js";
import { inboxAddress } from "./inbox-address.js";
import { inboxRule } from "./inbox-rules.js";

/**
 * How long the first person past the limit waits for others before one email
 * lists them all. The API stays up for it after answering the visitor, for
 * `maxDuration` in api/index.ts at most, so this leaves two minutes to send.
 */
export const GATHER_SECONDS = 180;

type Waiting = { record: CmsRecord; recipients: string[] };
type Operation = "hold" | "claim" | "sent" | "release";

async function rpc<T>(operation: Operation, input: object): Promise<T> {
  const url = process.env.AGENCY_SUPABASE_URL;
  const key = process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !sharedCms()) throw new ApiError(503, "form_emails_unavailable", "Form emails can't wait on this server.");
  const { workspace, site } = requestScope();
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("source_form_emails", { ws: workspace.key, website: site.slug, operation, input }).abortSignal(AbortSignal.timeout(8000));
  // Provider details can quote the submission. Only the code leaves this function.
  if (error || data == null) throw new ApiError(503, "form_emails_unavailable", `Form emails are unavailable (${error?.code || "no answer"}).`);
  return data;
}

/** Keeps a stored submission for the next summary. Throws where nothing can keep it. */
export async function holdEmail(submission: string, recipients: string[]): Promise<void> {
  const { opened } = await rpc<{ opened: boolean }>("hold", { id: submission, recipients, seconds: GATHER_SECONDS });
  if (opened) sendWaitingLater(GATHER_SECONDS + 1);
}

/** Runs after the visitor has their answer. If it is cut off, the next submission or the scheduled check sends what is due. */
export function sendWaitingLater(seconds = 0): void {
  if (!sharedCms()) return;
  const { workspace, site } = requestScope();
  const headers = { "x-workspace": workspace.key, "x-site": site.slug };
  waitUntil((async () => {
    if (seconds) await new Promise((resolve) => { setTimeout(resolve, seconds * 1000).unref(); });
    await sendWaiting(headers);
  })().catch(() => console.warn("[forms] Could not send the submissions that wait for an email. They are tried again.")));
}

/** 1,000 people at a time. A website accepts about that many submissions in 10 minutes. */
const PAGE = 100;
const PAGES = 10;

/** Emails everyone whose wait is over and says how many submissions that were. */
async function sendWaiting(headers: Record<string, string>): Promise<number> {
  const lease = randomUUID();
  const claim = () => rpc<Waiting[]>("claim", { lease, limit: PAGE });
  let page = await claim();
  if (!page.length) return 0;
  // The settings may have changed during the wait: who gets an email, and who may read answers.
  return withWorkspace({ headers }, true, async () => {
    const lists = new Map<string, Person[]>();
    const removed = new Map<string, Person[]>();
    let failed = false;
    let count = 0;
    try {
      for (let pages = 1; ; pages++) {
        count += page.length;
        for (const { record: { id, values }, recipients } of page) {
          const person = personOf(id, values);
          const current = inboxRule(values.originalForm || values.form)?.recipients ?? [];
          for (const to of recipients) {
            const list = current.includes(to) ? lists : removed;
            list.set(to, [...list.get(to) ?? [], person]);
          }
        }
        if (page.length < PAGE || pages === PAGES) break;
        page = await claim();
      }
      for (const [recipient, people] of removed) await rpc("sent", { lease, recipient, submissions: people.map(({ id }) => id) });
      // One after another: the email service takes a limited number a second from all websites together.
      for (const [to, people] of lists) {
        try {
          for (const { ids, mail } of await emailsFor(to, people)) {
            if (await sendSiteEmail({ to, ...mail }) !== "email") throw new Error("Email isn't set up.");
            await rpc("sent", { lease, recipient: to, submissions: ids });
          }
        } catch {
          // Provider details may contain recipient data or answers.
          failed = true;
        }
      }
    } finally {
      const dropped = await rpc<number>("release", { lease });
      if (dropped) console.error(`[forms] Gave up on ${dropped} emails after five attempts. The submissions remain unread.`);
    }
    if (failed) console.warn("[forms] Could not email every waiting submission. They are tried again.");
    return count;
  }, true);
}

async function emailsFor(to: string, people: Person[]): Promise<{ mail: Mail; ids: string[] }[]> {
  const site = currentSite()?.name ?? "Your website";
  const address = await inboxAddress(to);
  return address ? summaryEmails(site, people, address) : [{ mail: noticeEmail(site, people.length), ids: people.map(({ id }) => id) }];
}

/** The scheduled check. It only finds work when a sender was cut off or an email failed. */
export async function sendEveryWaiting(): Promise<{ sites: number; errors: number; submissions: number }> {
  let submissions = 0;
  const totals = await eachSite("form-emails", () => sharedCms(), async () => {
    const { workspace, site } = requestScope();
    const sent = await sendWaiting({ "x-workspace": workspace.key, "x-site": site.slug });
    submissions += sent;
  });
  return { ...totals, submissions };
}
