import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { watchVersion } from "../src/lib/watch-version";

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function watching(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const site = { version: "1", paused: false, offline: false, reads: 0, refreshes: 0, takes: true };
  const watch = watchVersion({
    read: async () => {
      site.reads += 1;
      if (site.offline) throw new Error("offline");
      return site.version;
    },
    refresh: async () => {
      site.refreshes += 1;
      return site.takes;
    },
    isPaused: () => site.paused
  });
  t.after(() => watch.stop());
  const pass = async (seconds: number) => {
    await settle();
    for (let i = 0; i < seconds; i++) {
      t.mock.timers.tick(1000);
      await settle();
    }
  };
  return { site, watch, pass };
}

test("a change is taken in once, within seconds, and tried again until it is", async (t) => {
  const { site, pass } = watching(t);
  await pass(6);
  assert.equal(site.refreshes, 0);
  site.version = "2";
  await pass(3);
  assert.equal(site.refreshes, 1);
  await pass(9);
  assert.equal(site.refreshes, 1);
  Object.assign(site, { version: "3", takes: false });
  await pass(6);
  assert.equal(site.refreshes, 3);
  site.takes = true;
  await pass(9);
  assert.equal(site.refreshes, 4);
});

test("a hidden tab asks nothing and catches up when it's opened", async (t) => {
  const { site, watch, pass } = watching(t);
  await pass(1);
  site.paused = true;
  site.version = "2";
  const { reads } = site;
  await pass(60);
  assert.equal(site.reads, reads);
  site.paused = false;
  watch.wake();
  await settle();
  assert.equal(site.refreshes, 1);
});

test("a tab that opened hidden or offline doesn't trust what it loaded", async (t) => {
  const { site, pass } = watching(t);
  site.paused = true;
  await pass(1);
  assert.equal(site.refreshes, 0);
  const late = watchVersion({ read: async () => "1", refresh: async () => { site.refreshes += 1; return true; }, isPaused: () => site.paused });
  t.after(() => late.stop());
  await settle();
  site.paused = false;
  late.wake();
  await settle();
  assert.equal(site.refreshes, 1);
});

test("it slows down when nobody is there or the API doesn't answer, and picks up again", async (t) => {
  const { site, watch, pass } = watching(t);
  await pass(6 * 60);
  let before = site.reads;
  await pass(60);
  assert.ok(site.reads - before <= 4, `${site.reads - before} reads in a quiet minute`);
  watch.touch();
  await settle();
  before = site.reads;
  await pass(30);
  assert.ok(site.reads - before >= 9);
  site.offline = true;
  before = site.reads;
  await pass(120);
  assert.ok(site.reads - before <= 7, `${site.reads - before} reads while offline`);
});
