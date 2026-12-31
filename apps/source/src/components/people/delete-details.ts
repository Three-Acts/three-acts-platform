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

/** An email in the administrator's own mail app, for them to finish. */
const email = (details: PersonDetails, subject: string, lines: string[]) => ({
  label: "Write email",
  href: `mailto:${encodeURIComponent(details.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`
});

/** What a delete leaves for somebody to do, while there is still a way to reach the person. `open` is where a message is. */
export function todo(details: PersonDetails, scope: DeleteScope, open: (submissionId: string) => string): TodoCopy[] {
  if (scope === "sign-in") return [{
    text: "Tell them you deleted their sign-in and kept their other details.",
    action: email(details, "Your sign-in is deleted", ["We deleted your sign-in and kept your other details."])
  }];
  const bookings = upcoming(details);
  const cancelled = bookings.length === 1 ? "booking is cancelled" : "bookings are cancelled";
  const news = ["their details are deleted", ...(details.orders ? ["their orders stay"] : []), ...(bookings.length ? [`their ${cancelled}`] : [])];
  return [
    {
      text: `Tell them ${news.length > 1 ? `${news.slice(0, -1).join(", ")} and ${news.at(-1)}` : news[0]}${bookings.length ? `:\n${bookings.join("\n")}` : "."}`,
      action: email(details, `Your details are deleted${bookings.length ? ` and your ${cancelled}` : ""}`, [
        "We deleted your details.", ...(details.orders ? ["We kept your orders."] : []), ...bookings.map((booking) => `Cancelled: ${booking}`)
      ])
    },
    ...details.mentions.map((mention) => ({ text: `Delete this message if you no longer need it. It has their email address in the text:\n${submission(mention)}`, action: { label: "Open message", href: open(mention.id) } })),
    ...(details.payments ? [{ text: `Look them up again once their open ${details.payments === 1 ? "payment is" : "payments are"} settled.` }] : []),
    ...(details.accountsAt ? [{ text: `Delete their account on ${details.accountsAt} as well.` }] : []),
    { text: "Delete the copies this can’t reach: emails in your inbox, exported files and other tools." }
  ];
}

/** What went in two goes, with what stays as `latest` has it. */
export const together = (earlier: PersonDetails, latest: PersonDetails): PersonDetails => ({
  ...latest,
  name: latest.name || earlier.name,
  accountId: latest.accountId ?? earlier.accountId,
  profile: latest.profile ?? earlier.profile,
  submissions: [...earlier.submissions, ...latest.submissions],
  reviews: earlier.reviews + latest.reviews,
  checkouts: earlier.checkouts + latest.checkouts
});

/** What a delete that stopped halfway had removed. Something may have arrived since, so each kind is compared by itself. */
export function removed(before: PersonDetails, now: PersonDetails): PersonDetails {
  const same = ({ booking, form, submittedAt }: PersonDetails["submissions"][number]) => [form, submittedAt, booking?.start].join();
  const still = now.submissions.map(same);
  return {
    ...now,
    name: now.name || before.name,
    accountId: now.accountId ? null : before.accountId,
    profile: now.profile ? null : before.profile,
    submissions: before.submissions.filter((entry) => {
      const at = still.indexOf(same(entry));
      if (at >= 0) still.splice(at, 1);
      return at < 0;
    }),
    reviews: Math.max(0, before.reviews - now.reviews),
    checkouts: Math.max(0, before.checkouts - now.checkouts)
  };
}

const wentLabels = (details: PersonDetails) => listing(goes(details, "details").map(({ label }) => label));

/** After a delete that stopped halfway: what is gone, and who still has to hear about it. */
export const alreadyGone = (went: PersonDetails) => ` Already deleted: ${wentLabels(went)}.`;
export function alreadyCancelled(went: PersonDetails): TodoCopy | undefined {
  const bookings = upcoming(went);
  if (!bookings.length) return undefined;
  const one = bookings.length === 1;
  return {
    text: `Their ${one ? "booking is" : "bookings are"} already cancelled, and they haven’t been told:\n${bookings.join("\n")}`,
    action: email(went, `Your ${one ? "booking is" : "bookings are"} cancelled`, bookings.map((booking) => `Cancelled: ${booking}`))
  };
}

/** What went, in one sentence. */
export function gone(details: PersonDetails, scope: DeleteScope, site: string): string {
  if (scope === "sign-in") return `${details.email} can’t sign in to ${site} any more, or sign up again. The rest of their details are still there. To delete those too, look them up again.`;
  return `${wentLabels(details)} deleted from ${site}, for ${details.email}.`;
}

export const doneTitle = ({ name, orders }: PersonDetails, scope: DeleteScope) => {
  const what = scope === "sign-in" ? "sign-in" : "details";
  return `${name ? `${name}’s ${what}` : `${what[0].toUpperCase()}${what.slice(1)}`} deleted${scope === "details" && orders ? `, except on ${count(orders, "order")}` : ""}`;
};
