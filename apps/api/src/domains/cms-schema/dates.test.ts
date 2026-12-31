import assert from "node:assert/strict";
import test from "node:test";
import { possibleDateOrders, readDateTime, writesTime, type DateOrder } from "./dates.js";

/** The stored value, or why there is none. */
const read = (text: string, order?: DateOrder, timeZone?: string) => Object.values(readDateTime(text, { order, timeZone }))[0];

test("a date like 01/02/2027 is read in the order given, and in none without one", () => {
  for (const text of ["01/02/2027", "1/2/2027", "01.02.2027", "01-02-2027", "01 02 2027", "01 / 02 / 2027", "01/02-2027", "01/02 2027", "1/2, 2027", "01/02/'27", "Mon 01/02/2027", "1/2/27", "1/2/2027 0:00", "01/02/2027 12:00:00 AM"]) {
    assert.equal(read(text, "day-first"), "2027-02-01T00:00:00.000Z", text);
    assert.equal(read(text, "month-first"), "2027-01-02T00:00:00.000Z", text);
    assert.equal(read(text), "unclear", text);
  }
  assert.equal(read("27/02/01", "year-first"), "2027-02-01T00:00:00.000Z");
  assert.equal(read("15/03/98", "day-first"), "1998-03-15T00:00:00.000Z");
});

test("a date that isn't real in its order is refused, never moved to another day", () => {
  assert.equal(read("13/02/2027", "month-first"), "invalid");
  assert.equal(read("02/13/2027", "day-first"), "invalid");
  assert.equal(read("01/02/2027", "year-first"), "invalid");
  for (const text of ["31/02/2027", "00/01/2027", "29/02/2027", "01/02/2027 25:00", "01/02/2027 (March)", "Marathon 01/02/2027"]) {
    assert.equal(read(text, "day-first"), "invalid", text);
  }
  for (const text of ["2027-02-30", "2027/02/30", "2027.13.01", "30 Feb 2027", "30-Feb-2027", "30-Feb-27", "Feb 30, 2027", "2027 Feb 30", "30/Feb/2027", "2027 / 02 / 30", "2027. 2. 30.", "31, June 2027",
    "1-3 Feb 2027", "2027-02-01/2027-02-03", "2027/02/01 25:00", "2027/02/01 7", "2027/02/01 noon", "1 Mayor 2027", "46054", "March 5", "1", "soon", "0000-01-01"]) {
    assert.equal(read(text), "invalid", text);
  }
});

test("a date that reads one way only needs no order, and an order doesn't change it", () => {
  for (const order of [undefined, "day-first", "month-first", "year-first"] as const) {
    for (const text of ["2027-02-01", "2027/02/01", "2027.2.1", "1 Feb 2027", "Feb 1, 2027", "1-Feb-2027", "1-Feb-27", "1/Feb/2027", "2027. 2. 1.", "1st February 2027", "Monday, February 1, 2027", "2027-02-01 00:00:00", "Feb 2027", "2027-02"]) {
      assert.equal(read(text, order), "2027-02-01T00:00:00.000Z", `${text} ${order}`);
    }
    assert.equal(read("2027-02-01T10:00:00-05:00", order), "2027-02-01T15:00:00.000Z");
    assert.equal(read("Mon, 01 Feb 2027 10:00:00 GMT", order), "2027-02-01T10:00:00.000Z");
    assert.equal(read("Mon Feb 01 2027 10:00:00 GMT+0200 (South Africa Standard Time)", order), "2027-02-01T08:00:00.000Z");
    assert.equal(read("2027-02-01T10:00:00.123Z", order), "2027-02-01T10:00:00.123Z");
  }
  assert.equal(read("05/05/2027"), "2027-05-05T00:00:00.000Z");
  assert.equal(read("05/05/27"), "unclear");
  assert.equal(read("13/13/2027"), "invalid");
  assert.equal(read("0001-01-01"), "0001-01-01T00:00:00.000Z");
});

test("a range of times or days, or a word after the time, is refused rather than read as a time zone", () => {
  for (const text of ["06/03/2027 19:30-21:00", "1 Feb 2027 10:00-12:00", "2027-02-01 08:00-17:00", "2027-02-01 10:00+1200", "2027-02-01 10:00 MAR", "2027-02-01 10:00 DEC",
    "2027-02-01T10:00-13:00", "2027-02-01T10:00+15:00", "2027-02-01T10:00+02:75", "2027-02-01 10:00 EST-0500", "2027-02-01 10:00:00-12:00:00", "2027-02-01T10:00-5"]) {
    assert.equal(read(text, "day-first"), "invalid", text);
  }
  for (const text of ["2027-02-01T10:00-05:00", "2027-02-01 10:00:00-05:00", "2027-02-01 10:00 GMT-0500", "2027-02-01 10:00 UTC-05:00", "2027-02-01 10:00 GMT-5", "2027-02-01 10:00:00-05", "Mon, 01 Feb 2027 10:00:00 -0500", "2027-02-01 10:00:00.000-0500", "2027-02-01 10:00 EST"]) {
    assert.equal(read(text), "2027-02-01T15:00:00.000Z", text);
  }
  assert.equal(read("2027-02-01T10:00+14:00"), "2027-01-31T20:00:00.000Z");
});

test("a very long text is refused at once", () => {
  const started = performance.now();
  for (const text of ["2027" + " ".repeat(200_000) + "x", "1".repeat(200_000)]) {
    assert.equal(read(text), "invalid");
    assert.equal(possibleDateOrders(text), null);
    assert.equal(writesTime(text), false);
  }
  assert.ok(performance.now() - started < 200);
});

test("a day and a time are on the site's clock, whatever the clock of the device or server", (t) => {
  const device = process.env.TZ;
  t.after(() => { if (device === undefined) delete process.env.TZ; else process.env.TZ = device; });
  for (const name of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
    process.env.TZ = name;
    for (const [site, midnight, evening] of [
      [undefined, "2027-02-01T00:00:00.000Z", "2027-03-05T19:30:00.000Z"],
      ["Africa/Johannesburg", "2027-01-31T22:00:00.000Z", "2027-03-05T17:30:00.000Z"],
      ["America/New_York", "2027-02-01T05:00:00.000Z", "2027-03-06T00:30:00.000Z"],
      ["Asia/Kathmandu", "2027-01-31T18:15:00.000Z", "2027-03-05T13:45:00.000Z"]
    ] as const) {
      for (const text of ["01/02/2027", "01/02/2027 0:00", "2027-02-01", "2027-02-01T00:00", "2027/02/01", "1 Feb 2027"]) assert.equal(read(text, "day-first", site), midnight, `${text} ${site}`);
      for (const text of ["05/03/2027 19:30", "05/03/2027 7:30 PM", "05/03/2027 7:30pm", "05/03/2027, 19:30:00", "19:30 05/03/2027", "5 March 2027 at 19:30", "19:30 Mar 5 2027"]) assert.equal(read(text, "day-first", site), evening, `${text} ${site}`);
      // Its own zone wins.
      for (const text of ["2027-03-05T19:30:00Z", "2027-03-05T14:30-05:00", "5 Mar 2027 21:30 GMT+0200", "2027-03-05 14:30 EST"]) assert.equal(read(text, undefined, site), "2027-03-05T19:30:00.000Z", `${text} ${site}`);
    }
  }
});

test("a time no clock shows is refused", () => {
  for (const time of ["24:01", "19:60", "19:30:75", "13:00 pm", "0:30 am", "19:30 XYZ"]) assert.equal(read(`2027-02-01 ${time}`), "invalid", time);
  assert.equal(read("2027-02-01 12:30 am"), "2027-02-01T00:30:00.000Z");
  assert.equal(read("2027-02-01 12:30 pm"), "2027-02-01T12:30:00.000Z");
  assert.equal(read("2027-02-01T10:00:00.289"), "2027-02-01T10:00:00.289Z");
});

test("the orders a date allows", () => {
  assert.deepEqual(possibleDateOrders("01/02/2027"), ["day-first", "month-first"]);
  assert.deepEqual(possibleDateOrders("13/02/2027"), ["day-first"]);
  assert.deepEqual(possibleDateOrders("02/13/2027"), ["month-first"]);
  assert.deepEqual(possibleDateOrders("31/02/2027"), []);
  assert.deepEqual(possibleDateOrders("01/02/27"), ["day-first", "month-first", "year-first"]);
  for (const text of ["", "2027-02-01", "2027-02-01 19.30.00", "1 Feb 2027 10:00", "2027", "soon"]) assert.equal(possibleDateOrders(text), null, text);
  assert.deepEqual(["2027-02-01", "2027-02-01 19:30", "1 Feb 2027 7 PM"].map(writesTime), [false, true, true]);
});
