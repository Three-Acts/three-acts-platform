import { useMemo, useRef, useState } from "react";
import { CaretLeftIcon, CaretRightIcon, PlusIcon } from "@phosphor-icons/react";
import { addDays, localNow } from "@three-acts/sdk/forms";
import type { CmsCollectionSummary, CmsRecord } from "../../cms/types";
import { bookedFor, bookingOf, calendarEntries, weekLabel, weekOf, type BookingForm } from "../../lib/bookings";
import { useNavigationGuard } from "../../workspace/navigation";
import { BareIconButton, Button, Tooltip } from "../atoms";
import { LoadFailure } from "../workspace/record-table";
import * as Toolbar from "../workspace/toolbar";
import { BookingCalendar, BookingTimeline } from "./booking-calendar";
import { CancelBookingDialog, MoveBookingDialog } from "./booking-dialogs";
import { BookingLayoutControl, type BookingLayout } from "./booking-layout-control";
import { BookingPanel, EntryPanel, NewBookingPanel } from "./booking-panels";

/** What the side panel shows. A booking opened from a block remembers it, for Back. */
type Panel = { kind: "entry"; key: string } | { kind: "booking"; id: string; from?: string } | { kind: "new"; start?: string };

type BookingsViewProps = {
  canManage: boolean;
  collection: CmsCollectionSummary;
  form: BookingForm;
  isLoading: boolean;
  loadError?: string | null;
  onLayout: (layout: BookingLayout) => void;
  onRetry: () => void;
  records: readonly CmsRecord[];
  title: string;
};

/** A booking form's calendar, one week at a time, with what's open beside it. */
export function BookingsView({ canManage, collection, form, isLoading, loadError, onLayout, onRetry, records, title }: BookingsViewProps) {
  const { guard } = useNavigationGuard();
  const now = localNow(form.timeZone);
  const [monday, setMonday] = useState(() => weekOf(now));
  const [panel, setPanel] = useState<Panel | null>(null);
  const [asking, setAsking] = useState<"move" | "cancel" | null>(null);
  const { availability } = form;
  const booked = useMemo(() => bookedFor(records, form.id), [form.id, records]);
  const entries = useMemo(() => calendarEntries(booked, monday, availability), [availability, booked, monday]);
  const view = useRef<HTMLDivElement>(null);

  // What the panel shows can go: the last booking of a session cancelled, or someone else's change.
  const entry = panel?.kind === "entry" ? entries.find(({ key }) => key === panel.key) : undefined;
  const open = panel?.kind === "booking" ? booked.find(({ record }) => record.id === panel.id) : undefined;
  if (panel && panel.kind !== "new" && !entry && !open) setPanel(null);

  const show = (next: Panel | null) => guard(() => setPanel(next));
  const turn = (weeks: number) => guard(() => {
    setPanel(null);
    setMonday(addDays(monday, weeks * 7));
  });
  const focusPanel = () => requestAnimationFrame(() => view.current?.querySelector<HTMLElement>("[data-panel-heading]")?.focus());
  const close = () => {
    // Back to the block that opened it, or to the button that started a new booking.
    const pressed = view.current?.querySelector<HTMLElement>("[aria-pressed=true][data-entry]");
    show(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) (pressed?.isConnected ? pressed : view.current?.querySelector<HTMLElement>("[data-toolbar-action=add-booking]"))?.focus();
    });
  };

  function openBooked(record: CmsRecord) {
    const booking = bookingOf(record);
    if (!booking) return setPanel(null);
    const week = weekOf(booking.start);
    setMonday(week);
    const around = calendarEntries(bookedFor([record, ...records.filter(({ id }) => id !== record.id)], form.id), week, availability)
      .find((candidate) => candidate.booked.some((other) => other.record.id === record.id));
    setPanel(around && (around.fill || around.booked.length > 1) ? { kind: "entry", key: around.key } : { kind: "booking", id: record.id });
    focusPanel();
  }

  // The calendar goes along to what is chosen, which can be weeks away.
  const setStart = (start: string | undefined) => {
    setPanel((current) => current?.kind === "new" ? { kind: "new", start } : current);
    if (start) setMonday(weekOf(start));
  };
  const selected = panel?.kind === "entry" ? panel.key
    : panel?.kind === "booking" ? panel.from ?? entries.find((candidate) => candidate.booked.some(({ record }) => record.id === panel.id))?.key
    : availability.type === "sessions" ? panel?.start : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col outline-none" data-list-region="" ref={view} tabIndex={-1}>
      <Toolbar.Root title={title}>
        <Toolbar.Title />
        <Toolbar.Actions>
          <span aria-live="polite" className="text-ui font-medium tabular-nums text-cms-text">{weekLabel(monday)}</span>
          <Tooltip content="Previous week"><BareIconButton aria-label="Previous week" onClick={() => turn(-1)}><CaretLeftIcon aria-hidden="true" size={14} /></BareIconButton></Tooltip>
          <Tooltip content="Next week"><BareIconButton aria-label="Next week" onClick={() => turn(1)}><CaretRightIcon aria-hidden="true" size={14} /></BareIconButton></Tooltip>
          {canManage ? (
            <Button data-toolbar-action="add-booking" disabled={isLoading || Boolean(loadError)} onClick={() => show({ kind: "new", start: availability.type === "sessions" && entry && entry.start > now ? entry.start : undefined })}>
              <PlusIcon aria-hidden="true" size={13} />Add booking
            </Button>
          ) : null}
          <BookingLayoutControl onChange={(layout) => guard(() => onLayout(layout))} value="calendar" />
        </Toolbar.Actions>
      </Toolbar.Root>
      {loadError ? <LoadFailure error={loadError} noun="bookings" onRetry={onRetry} /> : (
        <div aria-busy={isLoading || undefined} className="flex min-h-0 flex-1">
          {availability.type === "multi-day" ? (
            <BookingTimeline
              availability={availability}
              booked={isLoading ? [] : booked}
              monday={monday}
              now={now}
              onOpen={(id) => { show({ kind: "booking", id }); focusPanel(); }}
              selected={panel?.kind === "booking" ? panel.id : undefined}
            />
          ) : (
            <BookingCalendar
              availability={availability}
              entries={isLoading ? [] : entries}
              monday={monday}
              now={now}
              onOpen={({ booked: inside, fill, key }) => {
                show(!fill && inside.length === 1 ? { kind: "booking", id: inside[0].record.id } : { kind: "entry", key });
                focusPanel();
              }}
              selected={selected}
            />
          )}
          {entry ? <EntryPanel entry={entry} onClose={close} onOpen={(id) => { setPanel({ kind: "booking", id, from: entry.key }); focusPanel(); }} /> : null}
          {open && panel?.kind === "booking" ? (
            <BookingPanel
              canManage={canManage}
              collection={collection}
              onBack={panel.from ? () => { setPanel({ kind: "entry", key: panel.from! }); focusPanel(); } : undefined}
              onCancel={() => setAsking("cancel")}
              onClose={close}
              onMove={() => setAsking("move")}
              record={open.record}
            />
          ) : null}
          {panel?.kind === "new" ? <NewBookingPanel form={form} onAdded={openBooked} onClose={close} onStart={setStart} start={panel.start} /> : null}
        </div>
      )}
      {open && asking === "move" ? <MoveBookingDialog form={form} onClose={() => setAsking(null)} onMoved={openBooked} record={open.record} /> : null}
      {open ? (
        <CancelBookingDialog
          onCancelled={() => setPanel(panel?.kind === "booking" && panel.from ? { kind: "entry", key: panel.from } : null)}
          onClose={() => setAsking(null)}
          open={asking === "cancel"}
          record={open.record}
        />
      ) : null}
    </div>
  );
}
