import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, addMonths, clampDate, dayInMonth, localNow, monthDays, outsideLimits, parseDate, showDate } from "../src/lib/calendar";

test("a month is always six weeks from Monday", () => {
  const december = monthDays("2026-12");
  assert.equal(december.length, 42);
  assert.deepEqual([december[0], december[1], december[41]], ["2026-11-30", "2026-12-01", "2027-01-10"]);
  // Starts on a Monday, and fits four weeks exactly.
  assert.deepEqual([monthDays("2027-02")[0], monthDays("2027-02").length], ["2027-02-01", 42]);
  assert.equal(monthDays("2026-03")[0], "2026-02-23", "a first on a Sunday is the last day of its week");
});

test("moving by days and months crosses years and short months", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -13), "2024-12");
  assert.equal(dayInMonth("2026-01-31", "2028-02"), "2028-02-29");
  assert.equal(dayInMonth("2026-01-15", "2026-02"), "2026-02-15");
});

test("dates are read the ways people type them", () => {
  const read = (text: string, time?: string) => parseDate(text, time, "2026-12-27");
  for (const text of ["26 Dec 2026", "26 december 2026", "26th Dec", "Dec 26, 2026", "26/12/2026", "26-12-26", "26.12", "2026-12-26", " 26  DEC  2026 "]) assert.equal(read(text), "2026-12-26", text);
  assert.equal(read("3 Sept 2026"), "2026-09-03");
  for (const text of ["", "soon", "31 Feb 2026", "26/13/2026", "26 Dec 202", "0 Dec 2026", "26 Dec 2026, 11:00"]) assert.equal(read(text), undefined, text);
  assert.equal(read("26 Dec 2026", "09:30"), "2026-12-26T09:30", "a time that isn't typed is kept");
  assert.equal(read("26 Dec 2026, 11:03", "09:30"), "2026-12-26T11:03");
  assert.equal(read("2026-12-26T11:03", "09:30"), "2026-12-26T11:03");
  assert.equal(read("26 Dec 12:05 am", "09:30"), "2026-12-26T00:05");
  assert.equal(read("26 Dec 1:05pm", "09:30"), "2026-12-26T13:05");
  for (const text of ["26 Dec 24:00", "26 Dec 11:60", "26 Dec 13:00 pm"]) assert.equal(read(text, "09:30"), undefined, text);
});

test("what is shown can be read back, in every month", () => {
  for (let month = 1; month <= 12; month++) {
    const value = `2026-${String(month).padStart(2, "0")}-09T07:05`;
    assert.equal(parseDate(showDate(value), "00:00"), value);
  }
});

test("a limit given as a day covers all of that day", () => {
  assert.equal(outsideLimits("2026-12-27T23:30", undefined, "2026-12-27"), undefined);
  assert.equal(outsideLimits("2026-12-28", undefined, "2026-12-27"), "late");
  assert.equal(outsideLimits("2026-12-27", "2026-12-27T10:00"), undefined, "a day isn't too early because its morning is");
  assert.equal(clampDate("2026-12-27T09:00", "2026-12-27T10:01"), "2026-12-27T10:01");
  assert.equal(clampDate("2026-12-28", undefined, "2026-12-27"), "2026-12-27");
});

test("now is today, or the next five minutes with a time", () => {
  assert.equal(localNow(false, new Date(2026, 11, 27, 23, 58)), "2026-12-27");
  assert.equal(localNow(true, new Date(2026, 11, 27, 23, 58)), "2026-12-28T00:00");
  assert.equal(localNow(true, new Date(2026, 11, 27, 9, 1)), "2026-12-27T09:05");
});
