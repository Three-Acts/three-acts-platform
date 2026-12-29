import assert from "node:assert/strict";
import { test } from "node:test";
import type { Availability, Booking } from "@three-acts/sdk/forms";
import { createMockBookings, sampleBookingForms, sampleBookings } from "../src/cms/mock-bookings.ts";
import { availabilityProblem } from "../src/cms/site-forms.ts";
import type { CmsCollectionSummary, CmsRecord } from "../src/cms/types.ts";
import { countByForm } from "../src/components/forms/submissions.ts";
import { bookingRequest, freeItems, moveDraft, newDraft } from "../src/components/bookings/booking-draft.ts";
import { clockOptions, daysText, newSession, newTime, peopleRange, placeProblem, startAvailability } from "../src/lib/availability.ts";
import { bookedFor, bookingContext, bookingGroups, bookingOf, calendarEntries, compareBookings, fillText, newlyClosed, timelineRows, weekLabel, weekOf, type BookingForm } from "../src/lib/bookings.ts";
import { formRow, formTable, tableQuestions } from "../src/lib/form-table.ts";

const now = "2026-12-29T09:00";
const records = sampleBookings(now) as CmsRecord[];
const form = (id: string): BookingForm => {
  const { availability, fields } = sampleBookingForms.find((entry) => entry.id === id)!;
  return { id: id as BookingForm["id"], availability: availability!, fields: fields as BookingForm["fields"], timeZone: "UTC" };
};
const tasting = form("custom-tasting-booking");
const stay = form("custom-guesthouse-stay");
const collection = { id: "form-submissions", label: "Submissions", fields: [], listColumns: [] } as unknown as CmsCollectionSummary;

test("a week starts on Monday and says where it ends", () => {
  assert.equal(weekOf("2027-01-03T10:00"), "2026-12-28");
  assert.equal(weekOf("2026-12-28"), "2026-12-28");
  assert.equal(weekLabel("2026-12-28"), "28 Dec – 3 Jan");
});

test("a session is one block that counts everyone in it", () => {
  const entries = calendarEntries(bookedFor(records, tasting.id), "2026-12-28", tasting.availability);
  assert.deepEqual(entries.map(({ booked, fill, start }) => [start, fillText(fill!), booked.length]), [
    ["2026-12-30T18:00", "9 of 12", 4], ["2027-01-02T10:00", "Full", 5], ["2027-01-02T14:00", "5 of 12", 3]
  ]);
});

test("appointments that start in the same hour share a block", () => {
  const salon = form("custom-salon-booking");
  const entries = calendarEntries(bookedFor(records, salon.id), "2026-12-28", salon.availability);
  assert.ok(entries.some(({ booked, fill }) => booked.length > 1 && !fill));
  assert.ok(entries.every(({ from, to }) => to - from === 60));
});

test("a search leaves a session's count alone", () => {
  const booked = bookedFor(records, tasting.id);
  const group = bookingGroups([booked.find(({ booking }) => booking.start === "2026-12-30T18:00")!.record], booked, tasting.availability);
  assert.equal(fillText([...group.values()][0].fill!), "9 of 12");
});

test("longer bookings of the same item never share a row", () => {
  const availability = stay.availability as Extract<Availability, { type: "multi-day" }>;
  const rows = timelineRows(availability, bookedFor(records, stay.id), "2026-12-28");
  assert.deepEqual(rows.map(({ label }) => label), ["Double room 1", "Double room 2", "Double room 3", "Family room"]);
  for (const { bars } of rows) bars.slice(1).forEach((bar, index) => assert.ok(bar.from >= bars[index].to));
});

test("what's next comes first, and what's over comes last", () => {
  const starts = bookedFor(records, tasting.id).map(({ record }) => record).sort((left, right) => compareBookings(left, right, now)).map((record) => bookingOf(record)!.start);
  assert.equal(starts[0], "2026-12-30T18:00");
  assert.equal(starts.at(-1), "2026-12-26T10:00");
});

test("closing a date names the bookings on it, and only once", () => {
  const booked = bookedFor(records, tasting.id);
  const closed = { ...tasting.availability, closed: [{ date: "2026-12-30" }] };
  assert.equal(newlyClosed(tasting.availability, closed, booked, now).length, 4);
  assert.equal(newlyClosed(closed, closed, booked, now).length, 0);
  assert.equal(newlyClosed(tasting.availability, { ...closed, closed: [{ date: "2026-12-30", from: "09:00", to: "18:00" }] }, booked, now).length, 0, "closed until it starts");
});

test("a booking is only sent once there's room for it", () => {
  const context = bookingContext(tasting, records);
  const full = { ...newDraft(tasting.availability, "2027-01-02T10:00") };
  assert.equal(bookingRequest(tasting.availability, full, context), undefined);
  assert.deepEqual(bookingRequest(tasting.availability, { ...full, start: "2027-01-02T14:00", people: 7 }, context), { start: "2027-01-02T14:00", people: 7 });
  assert.equal(bookingRequest(tasting.availability, { ...full, start: "2027-01-02T14:00", people: 8 }, context), undefined);
});

test("moving a booking keeps everything but the time", () => {
  const booking: Booking = { type: "reservations", start: "2026-12-30T12:00", end: "2026-12-30T14:00", people: 2, resource: "table-two", amount: 1, item: { id: "table-two", label: "Table for two" } };
  const table = form("custom-table-booking").availability;
  assert.deepEqual(moveDraft(table, booking), { people: 2, item: "table-two", length: 120 });
  assert.ok(freeItems(stay.availability, { start: "2027-01-18", end: "2027-01-20", people: 2 }, bookingContext(stay, records)).length);
});

test("adding, moving and cancelling follow the form's rules", () => {
  const held: CmsRecord[] = [];
  const mock = createMockBookings({ records: () => held, settings: () => ({ definitions: sampleBookingForms, timeZone: "UTC" }) });
  // A Saturday that is still to come, whenever this runs.
  const saturday = new Date(Date.now() + 7 * 86_400_000);
  saturday.setUTCDate(saturday.getUTCDate() + (6 - saturday.getUTCDay()));
  const day = saturday.toISOString().slice(0, 10);
  const add = (people: number, at = "10:00") => mock.add({ form: "custom-tasting-booking", name: " Test Person ", fields: { phone: "083" }, booking: { start: `${day}T${at}`, people } });

  const first = add(4);
  assert.equal(first.values.submittedBy, "Test Person");
  add(6);
  assert.throws(() => add(4), /just been taken/);
  assert.throws(() => add(1, "11:07"));
  assert.throws(() => mock.add({ form: "custom-nothing", name: "A", fields: {}, booking: { start: `${day}T10:00` } }), /doesn’t take bookings/);

  mock.change(first.id, { action: "move", booking: { start: `${day}T14:00`, people: 4 } });
  assert.equal(bookingOf(held.find(({ id }) => id === first.id)!)!.start, `${day}T14:00`);
  add(4);
  mock.change(first.id, { action: "cancel" });
  assert.equal(bookedFor(held, tasting.id).length, 2);
  assert.throws(() => mock.change(first.id, { action: "cancel" }), /no longer exists/);
});

test("cancelled bookings no longer count, but the form still holds them", () => {
  const [first, ...rest] = bookedFor(records, tasting.id).map(({ record }) => record);
  const cancelled = { ...first, values: { ...first.values, booking: JSON.stringify({ ...bookingOf(first), status: "cancelled" }) } };
  assert.equal(countByForm([cancelled, ...rest]).get(tasting.id), rest.length);
  assert.equal(countByForm([cancelled, ...rest], true).get(tasting.id), rest.length + 1);
  assert.equal(bookedFor([cancelled], tasting.id).length, 0);
});

test("a form's table has its own questions as columns", () => {
  const booked = formTable(collection, tableQuestions([{ key: "old", label: "Old question", type: "text" }], tasting), tasting);
  assert.deepEqual(booked.listColumns.map(({ label }) => label), ["Name", "People", "Phone", "Notes", "Received"]);
  assert.deepEqual(booked.fields.map(({ label }) => label), ["Email", "Old question"], "the rest are in the column picker");
  const plain = formTable(collection, [{ key: "message", label: "Message", type: "textarea" }]);
  assert.deepEqual(plain.listColumns.map(({ label }) => label), ["Name", "Email", "Message", "Received"]);
  const { record } = bookedFor(records, tasting.id).find(({ booking }) => booking.start === "2026-12-30T18:00")!;
  assert.equal(formRow(record).values["answer:phone"], "083 555 0142");
  assert.equal(formRow(record), formRow(record), "the same row each time, so it isn't drawn again");
});

test("every kind of booking starts with settings that only need a name", () => {
  assert.equal(availabilityProblem(startAvailability("sessions")), undefined);
  assert.equal(placeProblem(startAvailability("appointments"))?.place, "services");
  assert.equal(placeProblem(startAvailability("reservations"))?.place, "items");
  assert.equal(placeProblem({ ...startAvailability("multi-day"), items: [] } as Availability)?.place, "items");
  assert.equal(placeProblem({ ...startAvailability("sessions"), times: [] } as Availability)?.place, "times");
  assert.equal(placeProblem({ ...startAvailability("appointments"), enabled: false }), undefined, "switched off");
});

test("days, groups and times read as people say them", () => {
  assert.equal(daysText({ days: [2, 3, 4, 5] }), "Tue to Fri");
  assert.equal(daysText({ days: [6] }), "Saturday");
  assert.equal(daysText({ days: [5, 1] }), "Mon, Fri");
  assert.equal(daysText({ days: [1, 2, 3, 4, 5, 6, 7] }), "Every day");
  assert.equal(peopleRange({ min: 1, max: 2 }), "1 to 2");
  assert.equal(peopleRange(undefined), "Any");
  const until = clockOptions("02:00", "18:00");
  assert.equal(until[0].value, "18:15");
  assert.equal(until.find(({ value }) => value === "02:00")?.group, "Next day");
  assert.ok(clockOptions("09:05").some(({ value }) => value === "09:05"), "a time set elsewhere stays");
});

test("another time follows the last one", () => {
  const [week] = [newTime([])];
  assert.deepEqual(newTime([week]).days, [6]);
  assert.deepEqual(newSession([{ id: "a", days: [7], from: "10:00", to: "11:00", slots: 8 }]).days, [1]);
});
