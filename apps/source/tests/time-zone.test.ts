import assert from "node:assert/strict";
import test from "node:test";
import { localNow, parseDate } from "../src/lib/calendar";
import { formatDateTime, formatDayMonth } from "../src/lib/format";
import { zoneName, zoneNote } from "../src/lib/time-zone";

const evening = "2027-02-01T17:30:00.000Z";

test("a date from the site shows on the site's clock, whatever the device's", (t) => {
  const device = process.env.TZ;
  t.after(() => { if (device === undefined) delete process.env.TZ; else process.env.TZ = device; });
  for (const zone of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
    process.env.TZ = zone;
    assert.equal(formatDateTime(evening, { timeZone: "Africa/Johannesburg" }), "1 Feb 2027, 19:30");
    assert.equal(formatDateTime("2027-01-31T22:00:00.000Z", { dateOnly: true, timeZone: "Africa/Johannesburg" }), "1 Feb 2027");
    assert.equal(formatDayMonth("2027-01-31T22:00:00.000Z", "Africa/Johannesburg"), "1 Feb");
    assert.equal(localNow(false, new Date("2027-01-31T22:30:00.000Z"), "Africa/Johannesburg"), "2027-02-01");
    assert.equal(localNow(true, new Date("2027-01-31T22:31:00.000Z"), "Africa/Johannesburg"), "2027-02-01T00:35");
  }
  assert.equal(parseDate("5 Mar", undefined, "2031-01-01"), "2031-03-05");
});

test("a date field names the site's time zone only when the device's clock differs", (t) => {
  const device = process.env.TZ;
  t.after(() => { if (device === undefined) delete process.env.TZ; else process.env.TZ = device; });
  process.env.TZ = "Africa/Johannesburg";
  assert.equal(zoneNote("Africa/Johannesburg", evening), "");
  assert.equal(zoneNote("Africa/Maputo", evening), "");
  assert.equal(zoneNote("America/New_York", evening), "This is in the website’s time zone, New York.");
  assert.equal(zoneNote("UTC", ""), "This is in the website’s time zone, UTC.");
  assert.equal(zoneName("America/Argentina/Buenos_Aires"), "Buenos Aires");
});
