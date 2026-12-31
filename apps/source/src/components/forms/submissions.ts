import { isCustomFormId, type Booking } from "@three-acts/sdk/forms";
import { OTHER_FORMS_ID } from "../../cms/site-forms";
import type { CmsCollectionSummary, CmsRecord, CmsRecordValue } from "../../cms/types";
import { isCancelled, replySubject } from "../../lib/bookings";
import { getRecordTitle } from "../../lib/records";
import { recordNoun } from "../../lib/format";
import { POSSIBLE_SPAM, submissionList } from "../../lib/form-submission";
import type { RecordFieldFilter } from "../../lib/record-query";

/** The field Forms splits submissions by. */
export const FORM_FIELD = "form";

export type FormOption = { label: string; value: string };

/** The site's forms, in the order the registry lists them. */
export function formOptions(collection: CmsCollectionSummary | undefined): FormOption[] {
  const field = collection?.fields.find(({ key }) => key === FORM_FIELD);
  return field && "options" in field && Array.isArray(field.options) ? field.options : [];
}

/** A form the site sends without a definition only has its ID: `custom-job-application` → "Job application". */
export function formNameFromId(id: string): string {
  if (!isCustomFormId(id)) return id;
  const words = id.slice("custom-".length).replaceAll("-", " ");
  return words[0].toUpperCase() + words.slice(1);
}

export function formLabel(collection: CmsCollectionSummary | undefined, value: CmsRecordValue | undefined): string {
  if (value === POSSIBLE_SPAM) return "Possible spam";
  const option = formOptions(collection).find((candidate) => candidate.value === value);
  return option?.label ?? (typeof value === "string" ? formNameFromId(value) : "");
}

/** Whether the site made this form in Source, so its questions can change there. */
export const isDefinedForm = (collection: CmsCollectionSummary | undefined, id: string): boolean =>
  isCustomFormId(id) && id !== OTHER_FORMS_ID && formOptions(collection).some(({ value }) => value === id);

/** The forms to list: the website's own, then every other by name, then possible spam if there is any. */
export function listedForms(collection: CmsCollectionSummary | undefined, counts: ReadonlyMap<string, number>): FormOption[] {
  // Nothing lands in "Other forms" until a site sends more undefined forms than it may.
  const known = formOptions(collection).filter(({ value }) => value !== OTHER_FORMS_ID || counts.has(value));
  const unknown = [...counts.keys()].filter((id) => id && id !== POSSIBLE_SPAM && !known.some(({ value }) => value === id)).map((value) => ({ label: formNameFromId(value), value }));
  const own = (custom: boolean) => [...known, ...unknown].filter(({ value }) => isCustomFormId(value) === custom);
  return [...own(false), ...own(true).sort((left, right) => left.label.localeCompare(right.label)),
    ...(counts.has(POSSIBLE_SPAM) ? [{ label: formLabel(collection, POSSIBLE_SPAM), value: POSSIBLE_SPAM }] : [])];
}

/** Narrows the table to one form. */
export const formFilter = (value: string): RecordFieldFilter => ({ key: FORM_FIELD, value });

/** How many submissions each form has, keyed by form value. Cancelled bookings are kept but no longer counted. */
export function countByForm(all: readonly CmsRecord[], cancelled = false): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of all) {
    if (!cancelled && isCancelled(record)) continue;
    const value = submissionList(record);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

/**
 * What a table's footer calls its rows: "41 submissions", "1 discount code",
 * "12 of 40 articles". Form submissions are just submissions in Forms.
 */
export function recordCountLabel(collection: CmsCollectionSummary, shown: number, total: number): string {
  const noun = recordNoun(collection, total);
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}

/** Historical checkbox values have no proven purpose. */
export function consentText(value: CmsRecordValue | undefined): string {
  return value === "yes" ? "Yes" : value === "no" ? "No" : "Unconfirmed";
}

export function canExportRecords(collection: CmsCollectionSummary): boolean {
  return collection.id !== "form-submissions" || collection.submissionAccess === "manage";
}

/** The delete confirmation's description. */
export function deleteSubmissionDescription(sender: string, hasAttachment: boolean): string {
  const owner = sender ? `${sender}’s` : "This";
  return hasAttachment
    ? `${owner} message and attachment are removed for good. This can’t be undone.`
    : `${owner} message is removed for good. This can’t be undone.`;
}

/** A `mailto:` that replies to the sender, with what it's about in the subject. */
export function replyHref(email: string, formName: string, booking?: Booking | null): string {
  const subject = booking ? replySubject(booking) : formName ? `Re: your ${formName.toLowerCase()} form message` : "Re: your message";
  return `${emailHref(email)}?subject=${encodeURIComponent(subject)}`;
}

export function emailHref(email: string): string {
  return `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}`;
}

/** "form-004-studio-portfolio.pdf" → "studio-portfolio.pdf": the site prefixes uploads with the submission id. */
export function attachmentName(url: string): string {
  const path = url.split(/[?#]/)[0];
  let last = path.slice(path.lastIndexOf("/") + 1) || url;
  try {
    last = decodeURIComponent(last);
  } catch {
    // A malformed escape: show the name as stored.
  }
  return last.replace(/^form-\d+-/, "") || last;
}

/** Who sent it. A newsletter signup doesn't ask for a name. */
export function senderOf(collection: CmsCollectionSummary, record: CmsRecord): { anonymous: boolean; name: string } {
  const { form, submittedBy } = record.values;
  const anonymous = form === "newsletter" && (submittedBy === "Newsletter subscriber" || submittedBy === "Newsletter signup request");
  return { anonymous, name: anonymous ? "Newsletter signup request" : getRecordTitle(collection, record) };
}
