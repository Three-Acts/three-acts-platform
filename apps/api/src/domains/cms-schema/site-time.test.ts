import assert from "node:assert/strict";
import test from "node:test";
import { fromSiteTime, toSiteTime } from "./site-time.js";

test("a time typed on the site's clock comes back as it was typed", () => {
  for (const [zone, stored] of [
    ["UTC", "2027-02-01T19:30:00.000Z"], ["Africa/Johannesburg", "2027-02-01T17:30:00.000Z"], ["America/New_York", "2027-02-02T00:30:00.000Z"],
    ["Asia/Kathmandu", "2027-02-01T13:45:00.000Z"], ["Pacific/Kiritimati", "2027-02-01T05:30:00.000Z"]
  ]) {
    assert.equal(fromSiteTime("2027-02-01T19:30", zone), stored, zone);
    assert.equal(toSiteTime(stored, zone), "2027-02-01T19:30", zone);
  }
});

test("a time is right on both sides of a clock change, and defined within one", () => {
  const newYork = (local: string) => fromSiteTime(local, "America/New_York");
  assert.equal(newYork("2027-03-14T01:59"), "2027-03-14T06:59:00.000Z");
  assert.equal(newYork("2027-03-14T03:00"), "2027-03-14T07:00:00.000Z");
  // 02:30 never comes that night: it moves on to 03:30.
  assert.equal(newYork("2027-03-14T02:30"), "2027-03-14T07:30:00.000Z");
  assert.equal(toSiteTime("2027-03-14T07:30:00.000Z", "America/New_York"), "2027-03-14T03:30");
  // 01:30 comes twice: the first one.
  assert.equal(newYork("2027-11-07T01:30"), "2027-11-07T05:30:00.000Z");
  assert.equal(newYork("2027-11-07T02:00"), "2027-11-07T07:00:00.000Z");
  // Midnight itself is skipped in Beirut. It is still that day.
  assert.equal(toSiteTime(fromSiteTime("2027-03-28T00:00", "Asia/Beirut"), "Asia/Beirut"), "2027-03-28T01:00");
});

test("early years and texts that aren't dates", () => {
  assert.equal(toSiteTime("0050-06-01T12:00:00.000Z", "UTC"), "0050-06-01T12:00");
  assert.equal(fromSiteTime("0050-06-01T12:00", "UTC"), "0050-06-01T12:00:00.000Z");
  assert.equal(fromSiteTime("", "UTC"), "");
  assert.equal(toSiteTime("", "UTC"), "");
  assert.equal(toSiteTime("soon", "Africa/Johannesburg"), "");
});
