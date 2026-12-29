import assert from "node:assert/strict";
import test from "node:test";
import {
  bookableItems, bookableTimes, formatBooking, formatStart, localNow, mostTaken, parseAvailability, parseBooking, placeBooking, takeFirstFree, upcomingSessions,
  type Appointments, type BusyTime, type MultiDay, type Reservations, type Sessions
} from "./bookings.js";

const rules = { closed: [], opens: 60, closes: 120 };
const now = "2026-12-29T10:00"; // A Tuesday.
const every = [1, 2, 3, 4, 5, 6, 7];

const salon: Appointments = {
  type: "appointments", ...rules, atOnce: 2, services: [{ id: "cut", label: "Cut", length: 45, break: 15 }],
  times: [{ id: "week", days: [2, 3, 4, 5], from: "09:00", to: "12:00" }]
};
const restaurant: Reservations = {
  type: "reservations", ...rules, length: 90, maxLength: 150, times: [{ id: "dinner", days: every, from: "18:00", to: "00:30" }],
  items: [{ id: "six", label: "Table for 6", quantity: 1, people: { min: 3, max: 6 } }, { id: "two", label: "Table for 2", quantity: 1, people: { min: 1, max: 2 } },
    { id: "four", label: "Table for 4", quantity: 1, people: { min: 1, max: 4 } }]
};
const tasting: Sessions = {
  type: "sessions", ...rules, closed: [{ date: "2027-01-01" }],
  times: [{ id: "evening", days: [3, 5], from: "18:00", to: "19:30", slots: 12 }, { id: "extra", days: [], date: "2027-01-02", from: "11:00", to: "12:00", slots: 6 }]
};
const guesthouse: MultiDay = {
  type: "multi-day", ...rules, minimum: 1, start: "14:00", end: "10:00",
  items: [{ id: "double", label: "Double room", quantity: 2, people: { min: 1, max: 2 } }, { id: "family", label: "Family room", quantity: 1, people: { min: 1, max: 4 } }]
};
const place = (...input: Parameters<typeof placeBooking>) => {
  const result = placeBooking(...input);
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.value;
};
const refused = (...input: Parameters<typeof placeBooking>) => {
  const result = placeBooking(...input);
  return result.ok ? "accepted" : result.field;
};

test("appointments start a service and its break apart, inside opening times and the booking window", () => {
  const times = bookableTimes(salon, { date: "2026-12-29", service: "cut" }, { now, busy: [] });
  assert.deepEqual(times, [], "all of them start within two hours");
  const busy: BusyTime[] = [1, 2].map(() => ({ resource: "", start: "2026-12-30T10:00", until: "2026-12-30T11:00", amount: 1 }));
  assert.deepEqual(bookableTimes(salon, { date: "2026-12-30", service: "cut" }, { now, busy }).map(({ free, start }) => [start.slice(11), free]),
    [["09:00", true], ["10:00", false], ["11:00", true]]);
  assert.equal(place(salon, { start: "2026-12-30T09:00", service: "cut" }, now).booking.until, "2026-12-30T10:00");
  assert.equal(refused(salon, { start: "2026-12-30T11:30", service: "cut" }, now), "start");
  assert.equal(refused(salon, { start: "2026-12-30T09:00", service: "colour" }, now), "service");
  assert.equal(refused(salon, { start: "2026-12-29T11:00", service: "cut" }, now), "start");
  assert.equal(refused(salon, { start: "2026-12-29T11:00", service: "cut" }, now, true), "accepted", "someone at the desk can still book it");
});

test("a reservation gets the smallest item that fits, and a bigger one only when that is taken", () => {
  const placement = place(restaurant, { start: "2026-12-30T19:00", people: 2 }, now);
  assert.deepEqual(placement.candidates.map(({ resource }) => resource), ["two", "four"]);
  const taken = (resource: string): BusyTime => ({ resource, start: "2026-12-30T18:00", until: "2026-12-30T19:30", amount: 1 });
  assert.equal(takeFirstFree(placement, [])?.item?.label, "Table for 2");
  assert.equal(takeFirstFree(placement, [taken("two")])?.item?.label, "Table for 4");
  assert.equal(takeFirstFree(placement, [taken("two"), taken("four")]), undefined);
  assert.equal(refused(restaurant, { start: "2026-12-30T19:00", people: 9 }, now), "people");
  assert.equal(refused(restaurant, { start: "2026-12-30T19:00", end: "2026-12-30T23:00", people: 2 }, now), "end");
  assert.deepEqual(bookableTimes(restaurant, { date: "2026-12-30", people: 9 }, { now, busy: [] }), []);
  assert.equal(bookableTimes(restaurant, { date: "2026-12-30", people: 2 }, { now, busy: [] }).at(-1)?.start, "2026-12-30T23:00", "the evening runs past midnight");
});

test("a session is shared until its slots are gone", () => {
  const busy: BusyTime[] = [{ resource: "evening", start: "2026-12-30T18:00", until: "2026-12-30T19:30", amount: 9 }];
  assert.deepEqual(upcomingSessions(tasting, { now, busy }, { limit: 3, people: 4 }).map(({ free, left, start }) => [start, left, free]), [
    ["2026-12-30T18:00", 3, false], ["2027-01-02T11:00", 6, true], ["2027-01-06T18:00", 12, true]
  ], "closed on January 1");
  assert.equal(refused(tasting, { start: "2027-01-01T18:00", people: 1 }, now), "start");
  assert.equal(refused(tasting, { start: "2026-12-30T18:00" }, now), "people");
  assert.equal(refused(tasting, { start: "2026-12-30T18:00", people: 13 }, now), "people");
  assert.equal(takeFirstFree(place(tasting, { start: "2026-12-30T18:00", people: 4 }, now), busy), undefined);
  assert.equal(takeFirstFree(place(tasting, { start: "2026-12-30T18:00", people: 3 }, now), busy)?.slots, 12);
});

test("a booking over several days needs an item that is free throughout, and one can start the day another ends", () => {
  const stay = (from: string, to: string): BusyTime => ({ resource: "family", start: `${from}T14:00`, until: `${to}T10:00`, amount: 1 });
  const free = (start: string, end: string, people = 2) => bookableItems(guesthouse, { start, end, people }, { now, busy: [stay("2027-01-02", "2027-01-04")] })
    .map(({ id, left }) => [id, left]);
  assert.deepEqual(free("2027-01-04", "2027-01-06"), [["double", 2], ["family", 1]]);
  assert.deepEqual(free("2027-01-03", "2027-01-06", 4), [["family", 0]]);
  assert.deepEqual(free("2027-01-04", "2027-01-04"), []);
  const { booking } = place(guesthouse, { start: "2027-01-04", end: "2027-01-06", people: 2, item: "double" }, now);
  assert.deepEqual([booking.start, booking.end], ["2027-01-04T14:00", "2027-01-06T10:00"]);
  assert.equal(refused({ ...guesthouse, closed: [{ date: "2027-01-05" }] }, { start: "2027-01-04", end: "2027-01-06", people: 2, item: "double" }, now), "end");
  assert.equal(formatBooking(booking), "Mon, Jan 4 to Wed, Jan 6");
});

test("overlaps count what is taken at the same moment, not everything in the period", () => {
  const busy: BusyTime[] = [["09:00", "10:00"], ["10:00", "11:00"], ["10:30", "11:30"]].map(([start, until]) =>
    ({ resource: "a", start: `2026-12-30T${start}`, until: `2026-12-30T${until}`, amount: 1 }));
  assert.equal(mostTaken(busy, "a", "2026-12-30T09:00", "2026-12-30T12:00"), 2);
  assert.equal(mostTaken(busy, "b", "2026-12-30T09:00", "2026-12-30T12:00"), 0);
});

test("times are the business's own clock", () => {
  assert.equal(localNow("Africa/Johannesburg", new Date("2026-12-29T23:30:00Z")), "2026-12-30T01:30");
  assert.equal(formatStart("2026-12-30T18:00"), "Wed, Dec 30, 6:00 PM");
});

test("stored availability and bookings are read strictly", () => {
  for (const availability of [salon, restaurant, tasting, guesthouse]) assert.deepEqual(parseAvailability(structuredClone(availability)), availability);
  const wrong: [object, RegExp][] = [
    [{ ...salon, services: [] }, /service/], [{ ...salon, extra: 1 }, /unsupported/], [{ ...salon, type: "other" }, /./],
    [{ ...restaurant, maxLength: 30 }, /maximum/], [{ ...tasting, closed: [{ date: "2026-02-30" }] }, /date/],
    [{ ...tasting, times: [tasting.times[0], { ...tasting.times[0], id: "again" }] }, /./]
  ];
  for (const [input, message] of wrong) assert.throws(() => parseAvailability(input), message);
  const booking = takeFirstFree(place(tasting, { start: "2026-12-30T18:00", people: 3 }, now), []);
  assert.deepEqual(parseBooking(JSON.stringify(booking)), booking);
  for (const value of ["", "{}", "nope", JSON.stringify({ ...booking, end: "2026-12-30T17:00" })]) assert.equal(parseBooking(value), null);
});
