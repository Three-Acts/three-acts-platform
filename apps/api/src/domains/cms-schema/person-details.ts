import { reviewEmail } from "./customer-review.js";
import { CmsError } from "./errors.js";
import { collectionRegistry } from "./registry.js";
import type { CmsCollection, CmsRecord, CmsRecordValue, PersonDetails, PersonDetailsQuery } from "./types.js";

const text = (value: CmsRecordValue | undefined) => typeof value === "string" ? value.trim() : "";
const customers = collectionRegistry.find(({ id }) => id === "customers")!;
const profileKeys = ["name", "email", "phone", "address", "city", "postalCode", "country", "marketingOptIn", "notes"];

/** Everything a website holds that a search for the address found. Matches are checked again here. */
export type PersonRecords = {
  accounts: { id: string; email: string; customerId: string }[];
  customers: CmsRecord[];
  submissions: CmsRecord[];
  reviews: CmsRecord[];
  orders: CmsRecord[];
  /** `broughtBy` when an open one says what brought the buyer. */
  checkouts: { ended: number; open: number; broughtBy: boolean };
};

/** What the forms store when nobody gave a name. */
const unsigned = new Set(["Form respondent", "Newsletter signup request", "Newsletter subscriber"]);
const signed = ({ values }: CmsRecord) => unsigned.has(text(values.submittedBy)) ? "" : text(values.submittedBy);

/** The address by itself, not as the end of a longer one. */
function names(record: CmsRecord, email: string) {
  const alone = new RegExp(`(?<![\\w.%+'-])${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`);
  // Answers to a form the site made itself are one JSON text, with its line breaks written out.
  return Object.values(record.values).some((value) => typeof value === "string" && alone.test(value.replace(/\\[nrt]/g, " ").toLowerCase()));
}

type Reading = {
  forms: CmsCollection | undefined;
  /** The booking a submission holds, and whether it still has to happen. */
  bookingOf: (record: CmsRecord) => PersonDetails["submissions"][number]["booking"];
  /** Whether accounts are on, so that a sign-in can be deleted by itself. */
  managesAccounts: boolean;
};

/** Splits what was found into the records to delete and what staff are shown first. The address decides, never a name. */
export function findPerson(query: PersonDetailsQuery, found: PersonRecords, { forms, bookingOf, managesAccounts }: Reading) {
  const email = reviewEmail(query);
  const has = (key: string) => (record: CmsRecord) => text(record.values[key]).toLowerCase() === email;
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  const profiles = found.customers.filter(has("email")).sort(byId);
  const accounts = found.accounts.filter((account) => account.email.trim().toLowerCase() === email || profiles.some(({ id }) => id === account.customerId));
  if (accounts.some((account) => account.email.trim().toLowerCase() !== email)) {
    throw new CmsError("conflict", "This profile’s sign-in uses another address. Check the person in People first.");
  }
  const submissions = found.submissions.filter(has("email")).sort(byId);
  const reviews = found.reviews.filter(has("customerEmail")).sort(byId);
  const orders = found.orders.filter(has("customerEmail"));

  const form = forms?.fields.find(({ key }) => key === "form");
  const labels = form?.type === "select" ? form.options : [];
  const formLabel = ({ values }: CmsRecord) => {
    const custom = text(values.customFields);
    if (custom) {
      try { return String((JSON.parse(custom) as { formLabel?: string }).formLabel || values.form); } catch { /* Older answers may not be readable. */ }
    }
    return labels.find(({ value }) => value === values.form)?.label ?? (text(values.form) || "Form");
  };
  const filled = (record: CmsRecord, key: string) => record.values[key] === true || (typeof record.values[key] === "string" && text(record.values[key]) !== "");

  const sent = (record: CmsRecord) => ({ form: formLabel(record), submittedAt: text(record.values.submittedAt) || record.createdAt });
  const newest = (a: { submittedAt: string }, b: { submittedAt: string }) => b.submittedAt.localeCompare(a.submittedAt);
  const details: PersonDetails = {
    email,
    revision: JSON.stringify([accounts.map(({ id }) => id).sort(), ...[profiles, submissions, reviews].map((records) => records.map(({ id, modifiedAt }) => [id, modifiedAt]))]),
    name: text(profiles[0]?.values.name) || (submissions.map((record) => ({ ...sent(record), name: signed(record) })).sort(newest).find(({ name }) => name)?.name ?? ""),
    accountId: accounts[0]?.id ?? null,
    profile: profiles.length ? customers.fields.filter(({ key }) => profileKeys.includes(key) && profiles.some((record) => filled(record, key))).map(({ label }) => label) : null,
    submissions: submissions.map((record) => {
      const booking = bookingOf(record);
      return { ...sent(record), ...(booking && { booking }) };
    }).sort(newest),
    reviews: reviews.length,
    orders: orders.length,
    checkouts: found.checkouts.ended,
    payments: found.checkouts.open,
    broughtBy: found.checkouts.broughtBy || orders.some((order) => filled(order, "visitSource")),
    mentions: found.submissions.filter((record) => !submissions.includes(record) && names(record, email))
      .map((record) => ({ id: record.id, ...sent(record), from: signed(record) || text(record.values.email) })).sort(newest),
    signInOnly: managesAccounts && accounts.length > 0
  };
  return { details, accounts, profiles, submissions, reviews, orders };
}
