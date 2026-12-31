import { createClient } from "@supabase/supabase-js";
import { waitUntil } from "@vercel/functions";
import { ApiError } from "../http.js";
import { eachSite } from "../site-worker.js";
import { requestScope, sharedCms, withWorkspace } from "../workspaces.js";
import { automationsConfigured, binding, configuredRoutes, siteRules } from "./config.js";
import { deliver, type Delivery } from "./delivery.js";

type Operation = "history" | "retry" | "claim" | "finish";

function unavailable(): never {
  throw new ApiError(503, "activity_unavailable", "Website activity is temporarily unavailable.");
}

async function rpc<T>(operation: Operation, input: object = {}): Promise<T> {
  const { workspace, site, editor } = requestScope();
  const url = process.env.AGENCY_SUPABASE_URL;
  const key = process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !sharedCms()) unavailable();
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("source_automation", {
    ws: workspace.key, website: site.slug, actor_id: editor?.id ?? null,
    session_nonce: editor?.sessionVersion ?? null, operation, input
  }).abortSignal(AbortSignal.timeout(8000));
  if (error?.code === "PT403") throw new ApiError(403, "forbidden", "Access denied.");
  if (error?.code === "PT404") throw new ApiError(404, "not_found", "Site unavailable.");
  if (error?.code === "PT409") throw new ApiError(409, "retry_unavailable", "This action can’t be retried. Refresh the activity list.");
  if (error || data == null) unavailable();
  return data;
}

export async function activity() {
  const events = await rpc<unknown[]>("history");
  return { events, configured: events.length > 0 || automationsConfigured() };
}

export async function retry(id: string) {
  const bindings = Object.fromEntries(siteRules().map(rule => [rule.id, binding(rule)]));
  await rpc("retry", { id, bindings });
  sendSoon();
  return { queued: true };
}

/** How many deliveries `source_automation` hands out at once. Each has a one-minute lease. */
const BATCH = 8;
/** Enough for a very busy minute. The rest stays due. */
const BATCHES = 25;

/** Sends everything that is due for the current website. */
async function deliverDue() {
  const totals = { delivered: 0, retry: 0, blocked: 0 };
  const rules = siteRules();
  const isWebhook = (job: Delivery) => rules.find(({ id }) => id === job.destination)?.action.type === "webhook";
  let broken = false;
  async function run(job: Delivery) {
    try {
      const outcome = await deliver(job, rules);
      if (await rpc<boolean>("finish", { id: job.id, lease: job.lease, outcome })) totals[outcome]++;
    } catch {
      broken = true;
    }
  }
  for (let batch = 0; batch < BATCHES; batch++) {
    const jobs = await rpc<Delivery[]>("claim");
    await Promise.all([
      ...jobs.filter(isWebhook).map(run),
      // One after another: the email service takes a limited number a second from all websites together.
      (async () => { for (const job of jobs) if (!isWebhook(job)) await run(job); })()
    ]);
    if (jobs.length < BATCH) break;
  }
  return { ...totals, broken };
}

/** A failed delivery is due again after a minute. */
const RETRY_SECONDS = 61;

/**
 * Sends what is due for the current website once the request has its answer,
 * so a sale's emails don't wait for a schedule. A failure gets one more try
 * here. Later ones go with the next sale or a scheduled check.
 */
export function sendSoon(): void {
  if (!sharedCms()) return;
  const { workspace, site } = requestScope();
  if (site.archived) return;
  const headers = { "x-workspace": workspace.key, "x-site": site.slug };
  // A scope of its own: the database hands work only to the server, never to the person who made the request.
  const pass = async () => withWorkspace({ headers }, true, deliverDue, true);
  waitUntil((async () => {
    // A database that didn't answer is worth the second try as much as a refused email.
    const again = await pass().then(({ broken, retry }) => broken || retry > 0, () => true);
    if (!again) return;
    await new Promise((resolve) => { setTimeout(resolve, RETRY_SECONDS * 1000).unref(); });
    await pass();
  })().catch(() => console.warn("[automations] Could not send everything. What is left stays queued.")));
}

export async function runAutomations() {
  // Include active sites even after the last rule was removed so outstanding
  // work can be marked blocked and old failed payloads can be discarded.
  const totals = { delivered: 0, retry: 0, blocked: 0 };
  const summary = await eachSite("automations", () => sharedCms(), async () => {
    const sent = await deliverDue();
    for (const outcome of ["delivered", "retry", "blocked"] as const) totals[outcome] += sent[outcome];
    if (sent.broken || !configuredRoutes()) unavailable();
  });
  return { ...summary, ...totals };
}
