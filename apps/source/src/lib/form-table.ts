import type { CmsCollectionSummary, CmsRecord, CmsRecordValue, ListColumn } from "../cms/types";
import { bookingOf, type BookingForm } from "./bookings";
import type { FieldDraft } from "./field-drafts";
import { answerText, parseSubmissionSnapshot } from "./form-submission";
import { visitSourceText } from "@three-acts/sdk/analytics";
import { formatClock, formatDay } from "@three-acts/sdk/forms";

const NONE = "—";
const text = (value: CmsRecordValue | undefined) => value === undefined || value === null || value === "" ? NONE : String(value);
const answerKey = (key: string) => `answer:${key}`;

type Question = Pick<FieldDraft, "key" | "label" | "type">;

/** A booking form's own questions, then any it used to ask. */
export function tableQuestions(asked: readonly Question[], form?: BookingForm): Question[] {
  if (!form) return [...asked];
  const own = form.fields.map(({ key, label, type }) => ({ key, label, type }));
  return [...own, ...asked.filter(({ key }) => !own.some((question) => question.key === key))];
}

/** One line for each of these: the first short answer and the first long one, or the first few short ones. */
function usualQuestions(questions: readonly Question[]): Question[] {
  const short = questions.filter(({ type }) => type !== "textarea" && type !== "file" && type !== "boolean" && type !== "email");
  const long = questions.find(({ type }) => type === "textarea");
  return long ? [...short.slice(0, 1), long] : short.slice(0, 3);
}

const questionColumn = ({ key, label, type }: Question): ListColumn => ({
  key: answerKey(key), label, width: type === "textarea" ? "minmax(200px, 2fr)" : "minmax(130px, 0.8fr)"
});

const bookingColumns: Record<BookingForm["availability"]["type"], ListColumn[]> = {
  sessions: [{ key: "booking:people", label: "People", width: "90px" }],
  appointments: [{ key: "booking:time", label: "Time", width: "90px" }, { key: "booking:service", label: "Service", width: "minmax(120px, 0.7fr)" }],
  reservations: [
    { key: "booking:time", label: "Time", width: "90px" }, { key: "booking:people", label: "People", width: "90px" }, { key: "booking:item", label: "Item", width: "minmax(120px, 0.7fr)" }
  ],
  "multi-day": [
    { key: "booking:from", label: "From", width: "100px" }, { key: "booking:to", label: "To", width: "100px" },
    { key: "booking:item", label: "Item", width: "minmax(120px, 0.7fr)" }, { key: "booking:people", label: "People", width: "90px" }
  ]
};

const NAME: ListColumn = { key: "submittedBy", label: "Name", width: "minmax(180px, 1fr)" };
const EMAIL: ListColumn = { key: "email", label: "Email", width: "minmax(200px, 1.2fr)" };
const RECEIVED: ListColumn = { key: "createdAt", label: "Received", valueType: "datetime", width: "160px" };

/**
 * One form as a table of its own. Every form asks something else, so its columns are
 * its questions. The pin menu offers the ones that aren't shown at first.
 */
export function formTable(collection: CmsCollectionSummary, questions: readonly Question[], form?: BookingForm): CmsCollectionSummary {
  const usual = usualQuestions(questions);
  const booked = form ? bookingColumns[form.availability.type] : [];
  const offered: Question[] = [
    ...(form ? [{ key: "", label: "Email", type: "text" }] : []),
    ...questions.filter((question) => !usual.includes(question))
  ];
  return {
    ...collection,
    listColumns: [NAME, ...booked, ...(form ? [] : [EMAIL]), ...usual.map(questionColumn), RECEIVED],
    // Only what a column can show. The records keep everything they had.
    fields: [
      ...offered.map(({ key, label }) => ({ key: key ? answerKey(key) : "email", label, type: "text" as const })),
      ...(form ? [] : collection.fields.filter(({ key }) => key === "score")),
      ...collection.fields.filter(({ key }) => key === "visitSource").map((field) => ({ ...field, type: "text" as const })),
      ...collection.fields.filter(({ key }) => key === "marketingConsent" && !form).map((field) => ({ ...field, label: "Marketing emails" }))
    ]
  };
}

/** Spam comes from every form, so its table says which. */
export const spamQuestions: Question[] = [{ key: "form", label: "Form", type: "text" }, { key: "message", label: "Message", type: "textarea" }];

export function spamRow(record: CmsRecord, form: string): CmsRecord {
  const row = formRow(record);
  return { ...row, values: { ...row.values, [answerKey("form")]: form } };
}

const rows = new WeakMap<CmsRecord, CmsRecord>();

/** A submission with its answers side by side. The same one each time, so a row that hasn't changed isn't drawn again. */
export function formRow(record: CmsRecord): CmsRecord {
  const known = rows.get(record);
  if (known) return known;
  const { values } = record;
  const booking = bookingOf(record);
  const row: CmsRecord = {
    ...record,
    createdAt: String(values.submittedAt || record.createdAt),
    values: {
      ...values,
      email: text(values.email),
      visitSource: text(visitSourceText(values.visitSource)),
      marketingConsent: values.marketingConsent === "yes" ? "Yes" : values.marketingConsent === "no" ? "No" : NONE,
      // The website's own forms keep these beside their other answers.
      ...Object.fromEntries(["company", "phone", "message", "attachment", "briefName"].map((key) => [answerKey(key), text(values[key])])),
      ...Object.fromEntries((parseSubmissionSnapshot(values.customFields)?.fields ?? []).map((answer) => [answerKey(answer.key), answerText(answer) || NONE])),
      ...(booking ? {
        "booking:time": formatClock(booking.start),
        "booking:from": formatDay(booking.start),
        "booking:to": formatDay(booking.end),
        "booking:people": text(booking.people),
        "booking:service": text(booking.service?.label),
        "booking:item": text(booking.item?.label)
      } : {})
    }
  };
  rows.set(record, row);
  return row;
}
