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
  ...(payments ? [{ label: count(payments, "open payment"), value: "With their name and email address, until it’s settled in Orders" }] : []),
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
const elsewhere: DetailRowCopy = { label: "Outside this website", value: "Sent emails, exported files and copies in other tools" };

/** Keeping the profile keeps the address taken. */
const keptRow = (row: DetailRowCopy): DetailRowCopy =>
  row.label === "Customer profile" ? { ...row, value: `${row.value}\nThey can’t sign up again with this email address` }
    : row.label.includes("review") ? { ...row, value: "On the product pages" } : row;

export const stays = (details: PersonDetails, scope: DeleteScope) => [
  ...(scope === "sign-in" ? recordRows(details).map(keptRow) : []), ...otherRows(details), ...mentionRow(details), elsewhere
];

/** What stays once the rest is gone. Messages to check are something to do by then. */
export const left = (details: PersonDetails, scope: DeleteScope) => scope === "sign-in" ? stays(details, scope) : [...otherRows(details), elsewhere];

const upcoming = (details: PersonDetails) => bookingsOf(details).filter((booking) => booking.ahead).map((booking) => `${booking.form}, ${when(booking)}`);

/** A full delete frees the time of a booking, and nobody is emailed. */
export function cancels(details: PersonDetails): TodoCopy | null {
  const bookings = upcoming(details);
  if (!bookings.length) return null;
  const one = bookings.length === 1;
  return {
    text: `This cancels ${one ? "an upcoming booking" : `${bookings.length} upcoming bookings`}, and no email goes out.`,
    action: {
      label: "Email them",
      href: `mailto:${encodeURIComponent(details.email)}?subject=${encodeURIComponent(one ? "Your booking is cancelled" : "Your bookings are cancelled")}&body=${encodeURIComponent(bookings.join("\n"))}`
    }
  };
}

/** What a full delete leaves for somebody to do, while there is still a way to reach the person. `open` is where a message is. */
export function todo(details: PersonDetails, open: (submissionId: string) => string): TodoCopy[] {
  const bookings = upcoming(details);
  return [
    ...(bookings.length ? [{ text: `Tell them their ${bookings.length === 1 ? "booking is" : "bookings are"} cancelled, if you haven’t yet:\n${bookings.join("\n")}`, action: cancels(details)!.action }] : []),
    ...details.mentions.map((mention) => ({ text: `Check a message with their email address in the text:\n${submission(mention)}`, action: { label: "Open message", href: open(mention.id) } })),
    ...(details.accountsAt ? [{ text: `Delete their account on ${details.accountsAt} as well.` }] : [])
  ];
}

/** What went, in one sentence. */
export function gone(details: PersonDetails, scope: DeleteScope, site: string): string {
  if (scope === "sign-in") return `${details.email} can’t sign in to ${site} any more.`;
  const labels = goes(details, scope).map(({ label }, index) => index ? label.toLowerCase() : label);
  const last = labels.pop();
  return `${labels.length ? `${labels.join(", ")} and ${last}` : last} deleted from ${site}, for ${details.email}.`;
}

export const doneTitle = ({ name, orders }: PersonDetails, scope: DeleteScope) => {
  const what = scope === "sign-in" ? "sign-in" : "details";
  return `${name ? `${name}’s ${what}` : `${what[0].toUpperCase()}${what.slice(1)}`} deleted${scope === "details" && orders ? `, except on ${count(orders, "order")}` : ""}`;
};
