import { z } from "zod";
import { parseBooking, type SubmissionAnswer } from "../../contracts/forms/index.js";
import type { CmsRecord } from "../../domains/cms-schema/index.js";
import { escapeHtml, type EmailMessage } from "../email.js";
import { bookingLines } from "./bookings.js";

type Answer = { label: string; text: string };
export type Mail = Omit<EmailMessage, "to">;
/** One person who filled in a form, as a reader of the inbox may see them. */
export type Person = { id: string; answers: Answer[]; email?: string };

function answerText({ value, optionLabel }: SubmissionAnswer): string {
  const show = (item: string | number | boolean) => typeof item === "boolean" ? (item ? "Yes" : "No") : String(item);
  return optionLabel ?? (Array.isArray(value) ? value.map(show).join(", ") : show(value));
}

function answersOf(values: Partial<CmsRecord["values"]>): Answer[] {
  const custom = typeof values.customFields === "string" && values.customFields
    ? (JSON.parse(values.customFields) as { fields: SubmissionAnswer[] }).fields : [];
  const booking = parseBooking(values.booking);
  return [
    ...(booking ? bookingLines(booking) : []),
    { label: "Name", text: String(values.submittedBy ?? "") },
    { label: "Email", text: String(values.email ?? "") },
    { label: "Company", text: String(values.company ?? "") },
    { label: "Phone", text: String(values.phone ?? "") },
    { label: "Message", text: String(values.message ?? "") },
    ...custom.map((answer) => ({ label: answer.label, text: answerText(answer) })),
    { label: "Attached PDF", text: String(values.briefName ?? "") }
  ].filter(({ text }) => text.trim());
}

/** Anyone can type anything into a public form. Only one plain address may become the address a reply goes to. */
export function replyAddress(value: unknown): string | undefined {
  const { data } = z.string().trim().max(254).pipe(z.email()).safeParse(value);
  return data;
}

export function personOf(id: string, values: Partial<CmsRecord["values"]>): Person {
  return { id, answers: answersOf(values), email: replyAddress(values.email) };
}

const paragraph = (text: string) => `<p>${escapeHtml(text)}</p>`;
const escaped = (value: string) => escapeHtml(value).replace(/\r\n?|\n/g, "<br>");

/** Gmail stacks emails with the same subject, where Reply answers the newest one. A header of its own keeps each person apart. */
const apart = () => ({ "X-Entity-Ref-ID": crypto.randomUUID() });

export function answersEmail(site: string, { answers, email }: Person, url: string): Mail {
  const unreachable = email ? [] : ["This person left no email address that works, so a reply won't reach them."];
  return {
    subject: `New form submission from ${site}`,
    text: [...answers.map(({ label, text }) => `${label}: ${text}`), ...unreachable, `Open it in Source: ${url}`].join("\n\n"),
    html: answers.map(({ label, text }) => `<p><strong>${escapeHtml(label)}</strong><br>${escaped(text)}</p>`).join("") +
      unreachable.map(paragraph).join("") + `<p><a href="${escapeHtml(url)}">Open it in Source</a></p>`,
    headers: apart(),
    ...(email && { replyTo: email })
  };
}

/** For an address that can't read submissions. It never says who wrote, so it has no reply address either. */
export function noticeEmail(site: string, count = 1): Mail {
  const text = `${site} has ${count === 1 ? "a new form submission" : `${count} more form submissions`}. ` +
    "The answers are left out because this address can't read submissions in Source. Someone with access can open " +
    `${count === 1 ? "it" : "them"} there.`;
  return { subject: count === 1 ? `New form submission from ${site}` : `${count} more form submissions from ${site}`, text, html: paragraph(text) };
}

/** Where nothing can remember the ones past the limit. */
export function limitEmail(site: string): Mail {
  const text = `${site} is getting more form submissions than it can email one by one. ` +
    "Every one of them is saved in Source. Open the inbox there to read the ones you got no email about.";
  return { subject: `More form submissions from ${site} are in Source`, text, html: paragraph(text) };
}

/** Gmail hides what comes after about 100 KB of an email. */
const EMAIL_BYTES = 80_000;
/** Full answers per summary. A flood of long messages gets short lines after this. */
const FULL_BYTES = 10 * EMAIL_BYTES;

/** Email apps open a new message to this person. */
const writeTo = (email: string) => `<a href="mailto:${escapeHtml(encodeURIComponent(email).replaceAll("%40", "@"))}">${escapeHtml(email)}</a>`;

/**
 * Everyone who got no email of their own, oldest first, in as few emails as the
 * inbox shows whole. Nobody is left out: past `FULL_BYTES` a person takes one
 * line with their name, contact details and the link to their answers.
 */
export function summaryEmails(site: string, people: Person[], address: string): { mail: Mail; ids: string[] }[] {
  const link = ({ id }: Person) => address + encodeURIComponent(id);
  if (people.length === 1) return [{ mail: answersEmail(site, people[0], link(people[0])), ids: [people[0].id] }];

  type Part = { ids: string[]; text: string[]; html: string[]; bytes: number; short: boolean };
  const parts: Part[] = [];
  let used = 0;
  for (const [index, person] of people.entries()) {
    const url = link(person);
    const short = used >= FULL_BYTES;
    const position = `${index + 1} of ${people.length}`;
    const answers = short
      ? person.answers.filter(({ label }) => ["Name", "Email", "Phone"].includes(label)).map(({ label, text }) => ({ label, text: text.slice(0, 254) }))
      : person.answers;
    const shown = ({ label, text }: Answer) => label === "Email" && person.email ? writeTo(person.email) : escaped(text);
    const open = `<a href="${escapeHtml(url)}">Open it in Source</a>`;
    const html = short
      ? `<p><strong>${position}</strong> ${[...answers.map(shown), open].join(", ")}</p>`
      : `<hr><h3>${position}</h3>${answers.map((answer) => `<p><strong>${escapeHtml(answer.label)}</strong><br>${shown(answer)}</p>`).join("")}<p>${open}</p>`;
    const text = short
      ? [`${position}: ${answers.map((answer) => answer.text).join(", ")}`, url].join("\n")
      : [`--- ${position} ---`, ...answers.map((answer) => `${answer.label}: ${answer.text}`), `Open it in Source: ${url}`].join("\n\n");
    const bytes = Buffer.byteLength(html);
    if (!short) used += bytes;
    let part = parts.at(-1);
    if (!part || part.short !== short || part.bytes + bytes > EMAIL_BYTES) {
      part = { ids: [], text: [], html: [], bytes: 0, short };
      parts.push(part);
    }
    part.ids.push(person.id);
    part.text.push(text);
    part.html.push(html);
    part.bytes += bytes;
  }
  return parts.map(({ html, ids, short, text }, index) => {
    const intro = [
      `${people.length} form submissions from ${site} got no email of their own, usually because many came at once. ` +
        (short ? "There are too many to write out in full, so these have a link to their answers." : "This is what each person sent, oldest first."),
      "Replying to this email doesn't reach the people below. Tap someone's email address to write to them."
    ];
    return {
      ids,
      mail: {
        subject: `${people.length} more form submissions from ${site}${parts.length > 1 ? ` (${index + 1} of ${parts.length})` : ""}`,
        text: [...intro, ...text].join("\n\n"),
        html: intro.map(paragraph).join("") + html.join(""),
        headers: apart()
      }
    };
  });
}
