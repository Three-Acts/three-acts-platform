import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { CalendarBlankIcon, ClockIcon, EnvelopeSimpleIcon, ProhibitIcon, UsersIcon } from "@phosphor-icons/react";
import { formatStart, type FormFieldValue } from "@three-acts/sdk/forms";
import { describeCmsError } from "../../cms/errors";
import type { CmsCollectionSummary, CmsRecord } from "../../cms/types";
import { bookingContext, bookingHours, bookingNote, bookingOf, fillText, forStaff, type BookingForm, type CalendarEntry } from "../../lib/bookings";
import { useRecordList, useWorkspaceActions, type RecordListView } from "../../workspace";
import { useNavigationGuard, useReportSaving } from "../../workspace/navigation";
import { Button, Checkbox, FormField, Input, insetFocusRing, Select, Textarea } from "../atoms";
import { buttonVariants } from "../atoms/styles";
import { cn } from "../../lib/class-names";
import { SubmissionDetails } from "../forms/submission-details";
import { formLabel, replyHref } from "../forms/submissions";
import { bookingRequest, newDraft } from "./booking-draft";
import { BookingFields } from "./booking-fields";
import { DetailLine, SidePanel } from "./side-panel";

/** Everyone in a session, or everyone who starts in the same hour. */
export function EntryPanel({ entry, onClose, onOpen }: { entry: CalendarEntry; onClose: () => void; onOpen: (recordId: string) => void }) {
  const { booked, fill, start } = entry;
  return (
    <SidePanel onClose={onClose} title={formatStart(start)}>
      {fill ? <>
        <dl className="m-0 px-3">
          <DetailLine icon={<ClockIcon size={16} />} label="Time" stacked>{bookingHours(booked[0].booking)}</DetailLine>
          <DetailLine icon={<UsersIcon size={16} />} label="Booked" stacked>{fillText(fill)}</DetailLine>
        </dl>
        <h3 className="m-0 flex h-8 items-center border-y border-cms-line-strong px-3 text-ui font-semibold text-cms-text">Bookings</h3>
      </> : null}
      <ul aria-label="Bookings" className="m-0 list-none p-0">
        {booked.map(({ booking, record }) => (
          <li key={record.id}>
            <button
              className={cn("flex h-8 w-full items-center gap-3 border-b border-cms-line px-3 text-left text-ui text-cms-muted transition-colors hover:bg-cms-raised hover:text-cms-text", insetFocusRing)}
              onClick={() => onOpen(record.id)}
              type="button"
            >
              <span className="min-w-0 flex-1 truncate">{String(record.values.submittedBy || "No name")}</span>
              <span className="shrink-0 tabular-nums text-cms-subtle">{bookingNote(booking)}</span>
            </button>
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}

type BookingPanelProps = {
  canManage: boolean;
  collection: CmsCollectionSummary;
  record: CmsRecord;
  onBack?: () => void;
  onCancel: () => void;
  onClose: () => void;
  onMove: () => void;
};

/** One booking, beside the calendar. */
export function BookingPanel({ canManage, collection, onBack, onCancel, onClose, onMove, record }: BookingPanelProps) {
  const { collections } = useWorkspaceActions();
  const { email, form } = record.values;
  return (
    <SidePanel
      backLabel="Back to the bookings"
      footer={email || canManage ? <>
        {email ? <a className={buttonVariants({ size: "sm", variant: "normal" })} href={replyHref(String(email), formLabel(collection, form), bookingOf(record))}><EnvelopeSimpleIcon aria-hidden="true" size={13} />Reply</a> : null}
        {canManage ? <>
          <Button onClick={onMove}><CalendarBlankIcon aria-hidden="true" size={13} />Move</Button>
          <Button onClick={onCancel}><ProhibitIcon aria-hidden="true" size={13} />Cancel booking</Button>
        </> : null}
      </> : undefined}
      onBack={onBack}
      onClose={onClose}
      title={String(record.values.submittedBy || "No name")}
    >
      <SubmissionDetails collection={collection} onDenied={() => void collections.refresh()} record={record} stacked />
    </SidePanel>
  );
}

const selectRecords = (view: RecordListView) => view.records;

type NewBookingPanelProps = {
  form: BookingForm;
  /** The session that was open, as a first choice. */
  start?: string;
  onAdded: (record: CmsRecord) => void;
  onClose: () => void;
  /** Lets the calendar show the chosen session. */
  onStart: (start: string | undefined) => void;
};

/** A booking someone makes by phone or at the desk. */
export function NewBookingPanel({ form, onAdded, onClose, onStart, start }: NewBookingPanelProps) {
  const id = useId();
  // Kept while the panel is open, so adding again after a lost connection never books twice.
  const [bookingId] = useState(() => crypto.randomUUID());
  const { list } = useWorkspaceActions();
  const { setSettingsDirty } = useNavigationGuard();
  const records = useRecordList(selectRecords);
  const availability = useMemo(() => forStaff(form.availability), [form.availability]);
  const context = useMemo(() => bookingContext(form, records), [form, records]);
  const [draft, setDraft] = useState(() => newDraft(availability, start));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, FormFieldValue>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useReportSaving(busy);
  const request = bookingRequest(availability, draft, context);
  const wrongEmail = email.trim() !== "" && !/^\S+@\S+\.\S+$/.test(email.trim());
  const dirty = Boolean(name.trim() || email.trim() || Object.values(answers).some(Boolean));

  useEffect(() => {
    setSettingsDirty(dirty, "This booking hasn’t been added.");
    return () => setSettingsDirty(false);
  }, [dirty, setSettingsDirty]);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    setProblem("");
    if (!name.trim() || wrongEmail || !request) return;
    setBusy(true);
    try {
      const fields = Object.fromEntries(Object.entries(answers).filter(([, value]) => value !== ""));
      const saved = await list.addBooking({ id: bookingId, form: form.id as `custom-${string}`, name: name.trim(), ...(email.trim() ? { email: email.trim() } : {}), fields, booking: request });
      setSettingsDirty(false);
      onAdded(saved);
    } catch (error) {
      setBusy(false);
      setProblem(describeCmsError(error));
    }
  }

  const answer = (key: string, value: FormFieldValue) => setAnswers((current) => ({ ...current, [key]: value }));
  return (
    <SidePanel
      footer={<>
        <Button disabled={busy} form={id} type="submit" variant="primary">{busy ? "Adding…" : "Add booking"}</Button>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
      </>}
      onClose={onClose}
      title="New booking"
    >
      <form aria-busy={busy || undefined} className="p-3" id={id} noValidate onSubmit={(event) => void add(event)}>
        <FormField error={checked && !name.trim() ? "Enter a name." : undefined} label="Name" required>
          <Input autoFocus disabled={busy} onValueChange={setName} value={name} />
        </FormField>
        <FormField error={checked && wrongEmail ? "This address isn’t complete." : undefined} label="Email">
          <Input disabled={busy} onValueChange={setEmail} type="email" value={email} />
        </FormField>
        <BookingFields availability={availability} context={context} disabled={busy} draft={draft} onChange={(next) => { setProblem(""); setDraft(next); onStart(next.start); }} />
        {form.fields.map((field) => {
          const { key, label, type } = field;
          const value = answers[key];
          if (type === "boolean") return (
            <label className="mb-4 flex items-center gap-2 text-ui text-cms-text" key={key}>
              <Checkbox ariaLabel={label} checked={value === true} onChange={(on) => answer(key, on)} />
              <span className="min-w-0 wrap-anywhere">{label}</span>
            </label>
          );
          return (
            <FormField key={key} label={label}>
              {field.type === "select" ? (
                <Select compactPopup disabled={busy} onValueChange={(next) => answer(key, next)} options={[{ label: "Choose one", value: "", placeholder: true }, ...field.options]} size="sm" value={String(value ?? "")} />
              ) : type === "textarea" ? <Textarea disabled={busy} onChange={(event) => answer(key, event.target.value)} rows={3} value={String(value ?? "")} />
                : <Input disabled={busy} onValueChange={(next) => answer(key, next)} value={String(value ?? "")} />}
            </FormField>
          );
        })}
        {problem || (checked && !request) ? <p className="m-0 text-ui text-cms-danger" role="alert">{problem || "Choose a time that’s free."}</p> : null}
      </form>
    </SidePanel>
  );
}

