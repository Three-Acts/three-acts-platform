import type { ReactNode } from "react";
import {
  BuildingsIcon, CalendarBlankIcon, CheckCircleIcon, ClockIcon, DownloadIcon, EnvelopeSimpleIcon, FileTextIcon, GaugeIcon, GlobeSimpleIcon, HashIcon, InfoIcon, ListBulletsIcon,
  LinkSimpleIcon, MegaphoneSimpleIcon, PaperclipIcon, PhoneIcon, SparkleIcon, SquaresFourIcon, TextAlignLeftIcon, TextTIcon, TrayIcon, UserIcon, UsersIcon, type Icon
} from "@phosphor-icons/react";
import { formatClock, formatDay } from "@three-acts/sdk/forms";
import { useSiteTimeZone } from "../../cms/backend-context";
import type { CmsCollectionSummary, CmsRecord } from "../../cms/types";
import { bookingHours, bookingOf } from "../../lib/bookings";
import { cn } from "../../lib/class-names";
import { formatDateTime } from "../../lib/format";
import { answerText, parseSubmissionSnapshot, type Answer } from "../../lib/form-submission";
import { visitSourceRows, VISIT_SOURCE_TITLE } from "../analytics/visit-source-rows";
import { Section } from "../atoms";
import { focusRing } from "../atoms/styles";
import { DetailLine } from "../bookings/side-panel";
import { BriefDownload } from "./brief-download";
import { attachmentName, consentText, emailHref, senderOf } from "./submissions";

const visitIcons = { ad: MegaphoneSimpleIcon, link: LinkSimpleIcon, unknown: GlobeSimpleIcon };

function iconOf({ key, optionLabel, value }: Answer): Icon {
  if (key === "phone") return PhoneIcon;
  if (key === "company") return BuildingsIcon;
  if (optionLabel !== undefined || Array.isArray(value)) return ListBulletsIcon;
  return typeof value === "boolean" ? CheckCircleIcon : typeof value === "number" ? HashIcon : TextTIcon;
}

/** Long answers go last, where they have room. */
const isLong = ({ value }: Answer) => typeof value === "string" && (value.length > 80 || value.includes("\n"));

function AnswerValue({ answer }: { answer: Answer }) {
  const { optionLabel, value } = answer;
  const choices = optionLabel === undefined ? Array.isArray(value) ? value.map(String) : undefined : [optionLabel];
  if (!choices?.length) return answerText(answer) || "—";
  return (
    <span className="flex flex-wrap gap-1">
      {choices.map((choice, index) => <span className="rounded-cms bg-cms-line-strong px-2 py-0.5" key={index}>{choice}</span>)}
    </span>
  );
}

type SubmissionDetailsProps = {
  collection: CmsCollectionSummary;
  record: CmsRecord;
  /** Values under their labels, in a side panel whose title is already the name. */
  stacked?: boolean;
  onDenied: () => void;
};

/** Everything a submission or a booking holds, as one list. */
export function SubmissionDetails({ collection, onDenied, record, stacked }: SubmissionDetailsProps) {
  const { values } = record;
  const timeZone = useSiteTimeZone();
  const booking = bookingOf(record);
  const sender = senderOf(collection, record);
  const email = String(values.email ?? "");
  const answers = parseSubmissionSnapshot(values.customFields)?.fields ?? [];
  const longQuestions = new Set(collection.bookings?.forms.find(({ id }) => id === values.form)?.fields.filter(({ type }) => type === "textarea").map(({ key }) => key));
  const goesLast = (answer: Answer) => longQuestions.has(answer.key) || isLong(answer);
  const message = String(values.message ?? "").trim();
  const newsletter = values.form === "newsletter";
  const hasLegacyConsent = values.consent !== undefined && values.consent !== null && values.consent !== "";
  // Someone who books hasn't always been asked. Only an answer is worth a line there.
  const asked = (value: unknown) => booking ? value === "yes" || value === "no" : Boolean(value) || hasLegacyConsent;
  const line = (key: string, LineIcon: Icon, label: string, value: ReactNode) => <DetailLine icon={<LineIcon size={16} />} key={key} label={label} stacked={stacked}>{value}</DetailLine>;
  const answerLine = (answer: Answer) => line(`answer-${answer.key}`, goesLast(answer) ? TextAlignLeftIcon : iconOf(answer), answer.label, <AnswerValue answer={answer} />);

  const visit = visitSourceRows(values.visitSource);

  return (<>
    <dl className={cn("m-0", stacked ? "px-3" : "px-4 py-1")}>
      {booking?.status === "cancelled" ? line("status", InfoIcon, "Status", "Cancelled") : null}
      {!booking ? null : booking.type === "multi-day" ? <>
        {line("from", CalendarBlankIcon, "From", `${formatDay(booking.start, true)}, ${formatClock(booking.start)}`)}
        {line("to", CalendarBlankIcon, "To", `${formatDay(booking.end, true)}, ${formatClock(booking.end)}`)}
      </> : <>
        {line("date", CalendarBlankIcon, "Date", formatDay(booking.start, true))}
        {line("time", ClockIcon, "Time", bookingHours(booking))}
      </>}
      {booking?.service ? line("service", SparkleIcon, "Service", booking.service.label) : null}
      {booking?.item ? line("item", SquaresFourIcon, "Item", booking.item.label) : null}
      {booking?.people ? line("people", UsersIcon, "People", booking.people) : null}
      {stacked || sender.anonymous ? null : line("name", UserIcon, "Name", sender.name)}
      {line("email", EnvelopeSimpleIcon, "Email", email ? (
        <a className={cn("rounded-cms-sm text-cms-text underline underline-offset-2 hover:text-cms-light", focusRing)} href={emailHref(email)}>{email}</a>
      ) : "—")}
      {values.company ? line("company", BuildingsIcon, "Company", String(values.company)) : null}
      {values.phone ? line("phone", PhoneIcon, "Phone", String(values.phone)) : null}
      {answers.filter((answer) => !goesLast(answer)).map(answerLine)}
      {asked(values.replyConsent) ? line("reply", CheckCircleIcon, "May store details", consentText(values.replyConsent)) : null}
      {asked(values.marketingConsent) ? line("marketing", CheckCircleIcon, "Marketing emails", newsletter && values.marketingConsent === "yes" ? "Yes, product updates and release news" : consentText(values.marketingConsent)) : null}
      {newsletter ? line("request", InfoIcon, "Request status", "Signup requested · Enrolment unconfirmed") : null}
      {values.attachment ? line("attachment", PaperclipIcon, "Attachment", <AttachmentChip url={String(values.attachment)} />) : null}
      {values.briefName ? line("brief", PaperclipIcon, "Project brief", <BriefDownload key={record.id} name={String(values.briefName)} onDenied={onDenied} recordId={record.id} />) : null}
      {!booking && values.score !== undefined && values.score !== null && values.score !== "" ? line("score", GaugeIcon, "Lead score", <span className="tabular-nums">{String(values.score)}</span>) : null}
      {values.originalForm ? line("original", HashIcon, "Original form ID", String(values.originalForm)) : null}
      {booking ? null : line("id", HashIcon, "Submission ID", String(values.submissionId || record.id))}
      {line("received", TrayIcon, "Received", <span className="tabular-nums">{formatDateTime(String(values.submittedAt || record.createdAt), { timeZone })}</span>)}
      {answers.filter(goesLast).map(answerLine)}
      {message ? line("message", TextAlignLeftIcon, "Message", message) : null}
    </dl>
    {visit.length ? (
      <Section className={cn("border-t border-cms-line pt-4", stacked ? "px-3" : "px-4")} inset={false} level={stacked ? 3 : 2} title={VISIT_SOURCE_TITLE}>
        <dl className="m-0">{visit.map(({ key, kind, label, value }) => line(key, visitIcons[kind], label, value))}</dl>
      </Section>
    ) : null}
  </>);
}

/** The file the sender attached: its name, opening it in a new tab or downloading it. */
function AttachmentChip({ url }: { url: string }) {
  const name = attachmentName(url);
  return (
    <a
      className={cn("inline-flex max-w-full items-center gap-2 rounded-cms border border-cms-line bg-cms-surface px-3 py-1.5 text-cms-text hover:border-cms-line-strong", focusRing)}
      download={name}
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      <FileTextIcon aria-hidden="true" className="shrink-0 text-cms-muted" size={16} />
      <span className="min-w-0 truncate">{name}</span>
      <DownloadIcon aria-hidden="true" className="shrink-0 text-cms-muted" size={16} />
      <span className="sr-only">(download)</span>
    </a>
  );
}
