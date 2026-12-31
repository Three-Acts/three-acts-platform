import { formatBooking } from "@three-acts/sdk/forms";
import type { PersonDetails } from "../../cms/types";
import { formatDateTime } from "../../lib/format";

/** `details` is what someone can ask for. `sign-in` leaves the records with a business that must keep them. */
export type DeleteScope = "details" | "sign-in";
export type DetailRowCopy = { label: string; value: string };
/** `href` is where somebody does it. */
export type TodoCopy = { text: string; action?: { label: string; href: string } };

const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`;
const day = (value: string) => formatDateTime(value, { dateOnly: true });
const sentence = (labels: string[]) => labels.map((label, index) => index ? label.toLowerCase() : label).join(", ");
const listing = (labels: string[]) => labels.length > 1 ? `${sentence(labels.slice(0, -1))} and ${labels.at(-1)!.toLowerCase()}` : labels.join();
const LISTED = 4;

function listed(values: string[]) {
  const shown = values.slice(0, LISTED).join("\n");
  return values.length > LISTED ? `${shown}\nand ${values.length - LISTED} more` : shown;
}

type Booking = NonNullable<PersonDetails["submissions"][number]["booking"]>;
const bookingsOf = ({ submissions }: PersonDetails) => submissions.flatMap(({ form, booking }) => booking ? [{ form, ...booking }] : []);
/** A past one with its year, one to come with its time. */
const when = (booking: Booking) => booking.ahead ? formatBooking(booking) : day(booking.start);

export const hasDetails = ({ accountId, profile, submissions, reviews, checkouts }: PersonDetails) =>
  Boolean(accountId || profile || submissions.length || reviews || checkouts);

const signInRow = ({ accountId }: PersonDetails): DetailRowCopy[] => accountId ? [{ label: "Sign-in", value: "With their saved cart, if they have one" }] : [];

function recordRows(details: PersonDetails): DetailRowCopy[] {
  const { profile, submissions, reviews, checkouts } = details;
  const messages = submissions.filter(({ booking }) => !booking);
  const bookings = bookingsOf(details);
  return [
    ...(profile ? [{ label: "Customer profile", value: sentence(profile) }] : []),
    ...(messages.length ? [{ label: count(messages.length, "form submission"), value: listed(messages.map(({ form, submittedAt }) => `${form}, ${day(submittedAt)}`)) }] : []),
    ...(bookings.length ? [{ label: count(bookings.length, "booking"), value: listed(bookings.map((booking) => `${booking.form}, ${when(booking)}`)) }] : []),
    ...(reviews ? [{ label: count(reviews, "review"), value: "Taken off the product pages" }] : []),
    ...(checkouts ? [{ label: count(checkouts, "unpaid checkout"), value: "The name, email address and items" }] : [])
  ];
}

const submission = ({ form, from, submittedAt }: PersonDetails["mentions"][number]) => `${form}, ${day(submittedAt)}${from ? `, from ${from}` : ""}`;

const otherRows = ({ orders, payments, accountsAt }: PersonDetails): DetailRowCopy[] => [
  ...(orders ? [{ label: count(orders, "order"), value: "With their name, contact details and address. Most businesses have to keep sales records by law." }] : []),
  ...(payments ? [{ label: count(payments, "open payment"), value: "With their name, contact details and address, until it’s settled. Look them up again after that." }] : []),
  ...(accountsAt ? [{ label: "Account and orders", value: `Kept on ${accountsAt}. Delete them there as well.` }] : [])
];

/** Sent from another address, so they may be somebody else's to delete. */
const mentionRow = ({ mentions }: PersonDetails): DetailRowCopy[] => mentions.length ? [{
  label: count(mentions.length, "other message"),
  value: `${listed(mentions.map(submission))}\n${mentions.length === 1 ? "Has" : "Have"} their email address in the text`
}] : [];

export const goes = (details: PersonDetails, scope: DeleteScope) =>
  scope === "sign-in" ? signInRow(details) : [...signInRow(details), ...recordRows(details)];

/** What no delete here can reach. */
const elsewhere = (scope: DeleteScope): DetailRowCopy => ({ label: "Outside this website", value: `Emails, exports and other tools${scope === "details" ? ", for you to delete" : ""}` });

const keptRow = (row: DetailRowCopy): DetailRowCopy => row.label.includes("review") ? { ...row, value: "On the product pages" } : row;

export const stays = (details: PersonDetails, scope: DeleteScope) => [
  ...(scope === "sign-in" ? recordRows(details).map(keptRow) : []), ...otherRows(details), ...mentionRow(details), elsewhere(scope)
];

/** What stays once the rest is gone. Messages and copies to check are something to do by then. */
export const left = (details: PersonDetails, scope: DeleteScope) => scope === "sign-in" ? stays(details, scope) : otherRows(details);

const upcoming = (details: PersonDetails) => bookingsOf(details).filter((booking) => booking.ahead).map((booking) => `${booking.form}, ${when(booking)}`);

/** A full delete frees the time of a booking, and nobody is emailed. */
export function cancels(details: PersonDetails): string {
  const { length } = upcoming(details);
  return length ? `This cancels ${length === 1 ? "an upcoming booking" : `${length} upcoming bookings`}. No email goes out, so tell them in the next step.` : "";
}

/** What a full delete leaves for somebody to do, while there is still a way to reach the person. `open` is where a message is. */
export function todo(details: PersonDetails, open: (submissionId: string) => string): TodoCopy[] {
  const bookings = upcoming(details);
  const one = bookings.length === 1;
  return [
    ...(bookings.length ? [{
      text: `Tell them their ${one ? "booking is" : "bookings are"} cancelled:\n${bookings.join("\n")}`,
      action: {
        label: "Write email",
        href: `mailto:${encodeURIComponent(details.email)}?subject=${encodeURIComponent(one ? "Your booking is cancelled" : "Your bookings are cancelled")}&body=${encodeURIComponent(bookings.join("\n"))}`
      }
    }] : []),
    ...details.mentions.map((mention) => ({ text: `Decide whether to delete a message that has their email address in it:\n${submission(mention)}`, action: { label: "Open message", href: open(mention.id) } })),
    ...(details.payments ? [{ text: `Look them up again once their open ${details.payments === 1 ? "payment is" : "payments are"} settled.` }] : []),
    ...(details.accountsAt ? [{ text: `Delete their account on ${details.accountsAt} as well.` }] : []),
    { text: "Delete the copies this can’t reach: emails in your inbox, exported files and other tools." }
  ];
}

/** After a delete that stopped halfway: what had gone by then. */
export function alreadyGone(before: PersonDetails, now: PersonDetails): string {
  const still = new Set(goes(now, "details").map(({ label }) => label));
  const labels = goes(before, "details").map(({ label }) => label).filter((label) => !still.has(label));
  return labels.length ? ` Already deleted: ${listing(labels)}.` : "";
}

/** What went, in one sentence. */
export function gone(details: PersonDetails, scope: DeleteScope, site: string): string {
  if (scope === "sign-in") return `${details.email} can’t sign in to ${site} any more, or sign up again. The rest of their details are still there.`;
  return `${listing(goes(details, scope).map(({ label }) => label))} deleted from ${site}, for ${details.email}.`;
}

export const doneTitle = ({ name, orders }: PersonDetails, scope: DeleteScope) => {
  const what = scope === "sign-in" ? "sign-in" : "details";
  return `${name ? `${name}’s ${what}` : `${what[0].toUpperCase()}${what.slice(1)}`} deleted${scope === "details" && orders ? `, except on ${count(orders, "order")}` : ""}`;
};
