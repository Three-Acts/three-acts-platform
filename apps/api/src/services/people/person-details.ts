import { createClient } from "@supabase/supabase-js";
import { parseBooking } from "../../contracts/forms/index.js";
import { CmsError, findPerson, reviewEmail, type CmsRecord, type DeletePersonDetails, type PersonDetails, type PersonDetailsQuery } from "../../domains/cms-schema/index.js";
import { getIdentityStore } from "../auth/identity-store.js";
import { checkoutsOf, forgetPerson } from "../finance/recovery.js";
import { siteFeatures } from "../features.js";
import { getDataStore } from "../cms/resolve-store.js";
import { siteCollectionRegistry } from "../cms/site-registry.js";
import { siteNow } from "../forms/bookings.js";
import { ApiError } from "../http.js";
import { canManageShopAtSite, sharedShopBinding } from "../shop/project-binding.js";
import { currentSite, currentWorkspace, requestScope, sharedCms } from "../workspaces.js";

/**
 * Looks past the site's features: one that is off now may have left records
 * behind, and those are someone's details too.
 */
async function search(id: string, email: string): Promise<CmsRecord[]> {
  const collection = siteCollectionRegistry().find((entry) => entry.id === id);
  if (!collection) return [];
  // Answers to a form the site made itself are stored as one text. Search that as well.
  const fields = collection.fields.map((field) => field.key === "customFields" ? { key: field.key, label: field.label, type: "textarea" as const } : field);
  return (await getDataStore().listRecords({ ...collection, fields }, { search: email })).records;
}

/** Accounts live in the website's shop. A shared website may have none. */
const hasAccounts = () => !sharedCms() || Boolean(currentSite()?.shop);

async function find(query: PersonDetailsQuery) {
  const email = reviewEmail(query);
  const [accounts, checkouts, customers, submissions, reviews, orders] = await Promise.all([
    hasAccounts() ? getIdentityStore().list() : [],
    hasAccounts() ? checkoutsOf(email) : { ended: 0, open: 0 },
    search("customers", email), search("form-submissions", email), search("product-reviews", email), search("orders", email)
  ]);
  const now = siteNow();
  return findPerson({ email }, { accounts, customers, submissions, reviews, orders, checkouts }, {
    managesAccounts: siteFeatures().includes("auth") && canManageShopAtSite(),
    forms: siteCollectionRegistry().find(({ id }) => id === "form-submissions"),
    bookingOf({ values }) {
      const booking = parseBooking(values.booking);
      return booking ? { type: booking.type, start: booking.start, end: booking.end, ahead: booking.status !== "cancelled" && booking.end > now } : undefined;
    }
  });
}

/** The People route has already required a site administrator. */
export async function personDetails(query: PersonDetailsQuery): Promise<PersonDetails> {
  const { details } = await find(query);
  if (canManageShopAtSite()) return details;
  const owner = sharedShopBinding()?.sourceSite;
  return { ...details, accountsAt: currentWorkspace()?.sites?.find(({ slug }) => slug === owner)?.name ?? "another website" };
}

const changed = () => new CmsError("conflict", "These details changed. Check them again before deleting.");

export async function deletePersonDetails(request: DeletePersonDetails): Promise<void> {
  const person = await find(request);
  if (person.details.revision !== request.revision) throw changed();
  if (sharedCms()) return deleteTogether(person);

  // One at a time, the profile last: if one fails, the person is still there to delete again.
  const store = getDataStore();
  const registry = siteCollectionRegistry();
  let gone = false;
  const step = async (work: () => Promise<unknown>) => {
    await work();
    gone = true;
  };
  const remove = async (id: string, records: CmsRecord[], checked = true) => {
    const collection = registry.find((entry) => entry.id === id)!;
    for (const record of records) await step(() => store.deleteRecord(collection, record.id, checked ? record.modifiedAt : undefined));
  };
  try {
    // First, because a database without this function has to say so before anything goes.
    const { checkouts, orders, payments } = person.details;
    if (checkouts || orders || payments) await step(async () => {
      const { error } = await forgetPerson(person.details.email);
      confirmDeleted({ data: { deleted: !error }, error });
    });
    await remove("form-submissions", person.submissions);
    await remove("product-reviews", person.reviews);
    for (const { id } of person.accounts) await step(() => getIdentityStore().delete(id));
    await remove("customers", person.profiles, false);
  } catch (error) {
    if (!gone) throw error;
    console.error("A person's details were only partly deleted", error instanceof Error ? error.name : "");
    throw new ApiError(503, "people_partly_deleted", "Not everything was deleted. Check what’s left and delete again.");
  }
}

/** The shared database deletes everything in one transaction, or nothing. */
async function deleteTogether({ accounts, details, profiles, reviews, submissions }: Awaited<ReturnType<typeof find>>): Promise<void> {
  const { workspace, site, editor } = requestScope();
  const url = process.env.AGENCY_SUPABASE_URL;
  const key = process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !editor) throw unavailable();
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const versions = (records: CmsRecord[]) => Object.fromEntries(records.map(({ id, modifiedAt }) => [id, modifiedAt]));
  confirmDeleted(await client.rpc("source_delete_person", {
    ws: workspace.key, website: site.slug, actor_id: editor.id, session_nonce: editor.sessionVersion ?? null,
    input: {
      email: details.email,
      submissions: versions(submissions),
      ...(hasAccounts() && { accounts: accounts.map(({ id }) => id), customers: versions(profiles), reviews: versions(reviews) })
    }
  }).abortSignal(AbortSignal.timeout(15_000)));
}

const unavailable = () => new ApiError(503, "people_unavailable", "Nothing was deleted. Try again in a few minutes.");

/** Only the database's own yes counts. Provider details can quote what was being deleted, so only the code is read. */
export function confirmDeleted({ data, error }: { data: unknown; error: { code?: string } | null }): void {
  if (!error && (data as { deleted?: unknown } | null)?.deleted === true) return;
  switch (error?.code) {
    case "PT403": throw new ApiError(403, "forbidden", "Site access was revoked.");
    case "PT404": throw new ApiError(404, "not_found", "Site unavailable.");
    case "PT409": throw changed();
    case "PGRST202":
    case "42883":
      throw new ApiError(503, "people_not_installed", "Deleting details isn't set up on this server yet. Ask your agency to finish the database setup.");
    case undefined:
    case "":
      // No answer, or one from something in between, doesn't say whether the database finished.
      throw new ApiError(503, "people_unconfirmed", "We couldn’t confirm the delete. Check what’s left before you try again.");
    default: throw unavailable();
  }
}
