import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeftIcon, CalendarBlankIcon, CopyIcon, DownloadIcon, EnvelopeSimpleIcon, ProhibitIcon, TrashIcon } from "@phosphor-icons/react";
import { bookingForm, bookingOf } from "../../lib/bookings";
import { parseSubmissionSnapshot } from "../../lib/form-submission";
import { useRecordSession, useWorkspaceActions, type RecordSessionView } from "../../workspace";
import { useNavigationGuard } from "../../workspace/navigation";
import { BareIconButton, Button, ConfirmDialog, ScrollArea, Tooltip, useToast } from "../atoms";
import { buttonVariants } from "../atoms/styles";
import { CancelBookingDialog, MoveBookingDialog } from "../bookings/booking-dialogs";
import * as Layout from "../editor/record-editor-layout";
import { SettingsHeader } from "../editor/settings-header";
import { SubmissionDetails } from "./submission-details";
import { canExportRecords, deleteSubmissionDescription, formLabel, replyHref, senderOf } from "./submissions";

const selectRecord = (view: RecordSessionView) => view.record;
const selectCollection = (view: RecordSessionView) => view.collection;
const selectError = (view: RecordSessionView) => view.loadError;
const selectIsGone = (view: RecordSessionView) => view.isGone;

/**
 * A form submission or a booking. Neither can be edited: Reply opens an email to
 * the sender, a booking can be moved or cancelled, and a submission deleted.
 */
export function SubmissionPane() {
  const record = useRecordSession(selectRecord);
  const collection = useRecordSession(selectCollection);
  const loadError = useRecordSession(selectError);
  const isGone = useRecordSession(selectIsGone);
  const { collections, list, session } = useWorkspaceActions();
  const { guard } = useNavigationGuard();
  const toast = useToast();
  const [asking, setAsking] = useState<"delete" | "move" | "cancel" | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  // Opening a submission lands on its title, as opening a record does.
  const recordId = record?.id;
  useEffect(() => {
    if (!recordId) return;
    rootRef.current?.querySelector<HTMLElement>("[data-record-heading]")?.focus({ preventScroll: true });
  }, [recordId]);

  if (!record || !collection) {
    if (loadError) return (
      <section className="m-auto grid justify-items-center gap-3 p-8 text-ui text-cms-text">
        <p role="alert">{isGone ? "This submission is no longer available. It may have been deleted, or you may not have access." : loadError}</p>
        <div className="flex gap-2">
          <Button onClick={() => session.select(null)}>Back to submissions</Button>
          {isGone ? null : <Button onClick={() => session.retryLoad()}>Retry</Button>}
        </div>
      </section>
    );
    return (
      <section aria-busy="true" className="grid min-w-0 flex-1 place-items-center bg-cms-bg p-8 text-center">
        <p className="m-0 text-ui text-cms-subtle" role="status">Loading submission…</p>
      </section>
    );
  }

  const { values } = record;
  const manager = canExportRecords(collection);
  const sender = senderOf(collection, record).name;
  const email = String(values.email ?? "");
  const booking = bookingOf(record);
  const stands = booking !== null && booking.status !== "cancelled";
  // A site with its own database has nowhere to keep the mark. A booking holds a time, so it is cancelled instead.
  const markable = values.spam !== "yes" && !stands && collection.fields.some(({ key }) => key === "spam");
  const form = bookingForm(collection, String(values.form ?? ""), [record]);
  const formName = parseSubmissionSnapshot(values.customFields)?.formLabel ?? formLabel(collection, values.form);

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(email);
      toast.push({ tone: "success", title: "Email address copied", duration: 3000 });
    } catch {
      toast.push({ tone: "error", title: "Couldn’t copy the email address", description: "Select the address and copy it manually.", duration: 5000 });
    }
  };

  return (
    <Layout.Root aria-label={`Submission from ${sender}`} id="record-editor" ref={rootRef}>
      <SettingsHeader
        action={
          <>
            {email ? (
              <a className={buttonVariants({ size: "sm", variant: "normal" })} href={replyHref(email, formName, booking)}>
                <EnvelopeSimpleIcon aria-hidden="true" size={13} />
                Reply
              </a>
            ) : null}
            {manager && stands && form ? (
              <Button onClick={() => setAsking("move")}><CalendarBlankIcon aria-hidden="true" size={13} />Move</Button>
            ) : null}
          </>
        }
        leading={
          <Tooltip content="Back to submissions">
            <BareIconButton aria-label="Back to submissions" onClick={() => guard(() => session.select(null))}>
              <ArrowLeftIcon aria-hidden="true" size={16} />
            </BareIconButton>
          </Tooltip>
        }
        more={[
          ...(email ? [{ label: "Copy email address", icon: <CopyIcon aria-hidden="true" size={13} />, onSelect: () => void copyEmail() }] : []),
          ...(manager ? [{ label: "Export as CSV", icon: <DownloadIcon aria-hidden="true" size={13} />, onSelect: () => list.exportRecords([record]) }] : [])
        ]}
        title={sender}
      />

      <ScrollArea className="min-h-0 flex-1">
        {values.unread === "yes" ? <SubmissionNotice action="Mark as read" failure="Couldn’t mark as read." key={`${record.id}:unread`} onAction={() => list.markSubmissionRead(record.id)}>Unread for everyone</SubmissionNotice> : null}
        {values.spam === "yes" ? <SubmissionNotice action="Not spam" failure="Couldn’t move the message." key={`${record.id}:spam`} onAction={() => list.markSubmissionNotSpam(record.id)}>Spam · {formName}</SubmissionNotice> : null}
        <SubmissionDetails collection={collection} onDenied={() => void collections.refresh()} record={record} />
      </ScrollArea>
      {manager || markable ? (
        <Layout.Footer
          start={markable ? <MarkSpamButton key={record.id} onAction={() => list.markSubmissionSpam(record.id)} /> : null}
          end={!manager ? null : stands ? (
            <Button onClick={() => setAsking("cancel")}><ProhibitIcon aria-hidden="true" size={13} />Cancel booking</Button>
          ) : (
            <Button onClick={() => setAsking("delete")} variant="danger-subtle"><TrashIcon aria-hidden="true" size={13} />Delete</Button>
          )}
        />
      ) : null}

      {asking === "move" && stands && form ? <MoveBookingDialog form={form} onClose={() => setAsking(null)} record={record} /> : null}
      <CancelBookingDialog onClose={() => setAsking(null)} open={manager && stands && asking === "cancel"} record={record} />
      <ConfirmDialog
        confirmLabel="Delete submission"
        description={deleteSubmissionDescription(sender, Boolean(values.attachment || values.briefName))}
        onConfirm={() => {
          setAsking(null);
          void list.deleteRecords([record.id]);
        }}
        onOpenChange={(open) => { if (!open) setAsking(null); }}
        open={manager && asking === "delete"}
        title="Delete this submission?"
      />
    </Layout.Root>
  );
}

function MarkSpamButton({ onAction }: { onAction: () => Promise<void> }) {
  const [status, setStatus] = useState<"idle" | "saving" | "failed">("idle");
  return (
    <>
      <Button aria-disabled={status === "saving"} onClick={() => {
        if (status === "saving") return;
        setStatus("saving");
        onAction().catch(() => setStatus("failed"));
      }}>
        <ProhibitIcon aria-hidden="true" size={13} />{status === "saving" ? "Saving…" : "Mark as spam"}
      </Button>
      {status === "failed" ? <span className="text-ui text-cms-muted" role="alert">Couldn’t mark it. Try again.</span> : null}
    </>
  );
}

type SubmissionNoticeProps = { action: string; children: ReactNode; failure: string; onAction: () => Promise<void> };

/** What marks a submission out from the others, and the button that clears it. */
function SubmissionNotice({ action, children, failure, onAction }: SubmissionNoticeProps) {
  const [status, setStatus] = useState<"idle" | "saving" | "failed">("idle");
  const button = useRef<HTMLButtonElement>(null);
  async function clear() {
    if (status === "saving") return;
    const heading = button.current?.closest("#record-editor")?.querySelector<HTMLElement>("[data-record-heading]");
    setStatus("saving");
    try {
      await onAction();
      if (heading?.isConnected && (document.activeElement === button.current || document.activeElement === document.body)) {
        heading.focus({ preventScroll: true });
      }
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cms-line px-4 py-2 text-ui text-cms-muted">
      <span>{children}</span>
      {status === "failed" ? <span role="alert">{failure}</span> : null}
      <Button ref={button} aria-disabled={status === "saving"} onClick={() => void clear()}>
        {status === "saving" ? "Saving…" : status === "failed" ? "Retry" : action}
      </Button>
    </div>
  );
}
