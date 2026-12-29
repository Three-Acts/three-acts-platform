import { formatBooking } from "@three-acts/sdk/forms";
import { useId, useMemo, useState, type FormEvent } from "react";
import { describeCmsError } from "../../cms/errors";
import type { CmsRecord } from "../../cms/types";
import { bookingContext, bookingOf, forStaff, peopleText, type BookingForm } from "../../lib/bookings";
import { useRecordList, useWorkspaceActions, type RecordListView } from "../../workspace";
import { useReportSaving } from "../../workspace/navigation";
import { Button, ConfirmDialog, Modal, useToast } from "../atoms";
import { bookingRequest, moveDraft } from "./booking-draft";
import { BookingFields } from "./booking-fields";

const selectRecords = (view: RecordListView) => view.records;
const nameOf = (record: CmsRecord) => String(record.values.submittedBy || "this booking");
/** Only said when it's true: a booking made at the desk may have no address. */
const getsEmail = (record: CmsRecord) => record.values.email ? `${nameOf(record).split(" ")[0]} gets an email.` : "";

/** Another time for the same booking. */
export function MoveBookingDialog({ form, onClose, onMoved, record }: { form: BookingForm; onClose: () => void; onMoved?: (record: CmsRecord) => void; record: CmsRecord }) {
  const id = useId();
  const { list } = useWorkspaceActions();
  const records = useRecordList(selectRecords);
  const booking = bookingOf(record)!;
  const availability = useMemo(() => forStaff(form.availability), [form.availability]);
  const context = useMemo(() => bookingContext(form, records, record.id), [form, record.id, records]);
  const [keeps] = useState(() => moveDraft(availability, booking));
  const [draft, setDraft] = useState(keeps);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useReportSaving(busy);
  const request = bookingRequest(availability, draft, context);

  async function move(event: FormEvent) {
    event.preventDefault();
    if (!request || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const saved = await list.moveBooking(record.id, request);
      onClose();
      onMoved?.(saved);
    } catch (error) {
      setBusy(false);
      setProblem(describeCmsError(error));
    }
  }

  return (
    <Modal
      className="w-110"
      footer={<>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !request} form={id} type="submit" variant="primary">{busy ? "Moving…" : "Move booking"}</Button>
      </>}
      onClose={() => { if (!busy) onClose(); }}
      open
      title={`Move ${nameOf(record)}`}
    >
      <form aria-busy={busy || undefined} className="p-1" id={id} noValidate onSubmit={(event) => void move(event)}>
        <BookingFields availability={availability} context={context} disabled={busy} draft={draft} moving={{ from: booking.start, keeps }} onChange={(next) => { setProblem(""); setDraft(next); }} />
        {problem ? <p className="m-0 mt-4 text-ui text-cms-danger" role="alert">{problem}</p>
          : getsEmail(record) ? <p className="m-0 mt-4 text-ui text-cms-muted">{getsEmail(record)}</p> : null}
      </form>
    </Modal>
  );
}

export function CancelBookingDialog({ onCancelled, onClose, open, record }: { onCancelled?: () => void; onClose: () => void; open: boolean; record: CmsRecord }) {
  const { list } = useWorkspaceActions();
  const toast = useToast();
  const booking = bookingOf(record);
  if (!booking) return null;
  const what = [booking.service?.label ?? booking.item?.label, booking.people ? peopleText(booking.people) : ""].filter(Boolean).join(" for ");
  const describes = booking.type === "sessions" ? `for ${peopleText(booking.people ?? 1)}` : what;
  return (
    <ConfirmDialog
      cancelLabel="Keep booking"
      confirmLabel="Cancel booking"
      description={[`${formatBooking(booking)}${describes ? `${booking.type === "sessions" ? " " : ", "}${describes}` : ""}.`, getsEmail(record)].filter(Boolean).join(" ")}
      onConfirm={() => {
        list.cancelBooking(record.id).then(onCancelled, (error: unknown) => {
          toast.push({ tone: "error", emphasis: "tinted", title: "Couldn’t cancel the booking", description: describeCmsError(error), duration: 8000 });
        });
      }}
      onOpenChange={(next) => { if (!next) onClose(); }}
      open={open}
      title={`Cancel ${nameOf(record)}’s booking?`}
    />
  );
}
