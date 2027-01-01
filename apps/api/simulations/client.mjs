// One person's browser: a session, a network and a habit of clicking. Every
// request is logged with what the person meant to do and what came back.
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

export const origin = process.env.LAB_ORIGIN ?? "http://127.0.0.1:5300";
export const PASSWORD = "lab-password-1";

/** The same seed always makes the same people do the same things. */
export function random(seed) {
  let state = [...String(seed)].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)], between: (a, b) => a + Math.floor(next() * (b - a + 1)) };
}

/** Milliseconds each way, and how often the request or only its answer is lost. */
export const networks = {
  fibre: { delay: [1, 8] },
  office: { delay: [10, 40] },
  "3g": { delay: [100, 350] },
  "2g": { delay: [400, 1200] },
  flaky: { delay: [20, 250], lostBefore: 0.08, lostAfter: 0.08 },
  tunnel: { delay: [50, 400], lostBefore: 0.18, lostAfter: 0.14 }
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export { wait };

export class Lost extends Error {}

export class Person {
  constructor(simulation, { name, network = "fibre", address, workspace, site, token, instance } = {}) {
    Object.assign(this, { simulation, name, network, address, workspace, site, token, instance });
    this.random = random(simulation.id + name);
  }
  with(changes) { return Object.assign(Object.create(Person.prototype), this, changes); }

  async once(method, path, { body, headers = {}, raw } = {}) {
    const profile = networks[this.network];
    const started = Date.now();
    await wait(this.random.between(...profile.delay));
    const entry = { at: new Date().toISOString(), sim: this.simulation.id, who: this.name, network: this.network, step: this.simulation.step, method, path };
    if (this.random.chance(profile.lostBefore ?? 0)) {
      this.simulation.log({ ...entry, lost: "request" });
      throw new Lost("The connection dropped before the request arrived.");
    }
    let response, text;
    try {
      response = await fetch(`${origin}/api${path}`, {
        method, redirect: "manual", signal: AbortSignal.timeout(45_000),
        headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(this.address && { "x-lab-address": this.address }),
          ...(this.workspace && { "x-workspace": this.workspace }), ...(this.site && { "x-site": this.site }),
          ...(this.token && { authorization: `Bearer ${this.token}` }), ...(this.instance !== undefined && { "x-lab-instance": String(this.instance) }), ...headers },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body))
      });
      text = await response.text();
    } catch (error) {
      this.simulation.log({ ...entry, status: 0, ms: Date.now() - started, error: String(error) });
      if (process.env.CRASHES) { this.simulation.count("serverGone"); throw new Lost("The server went away."); }
      this.simulation.anomaly("no_answer", `${method} ${path} gave no answer: ${error}`);
      return { status: 0, error: { code: "no_answer", message: String(error) } };
    }
    await wait(this.random.between(...profile.delay));
    const serverMs = Number(response.headers.get("x-lab-ms")) || undefined;
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = undefined; }
    const result = { status: response.status, data: parsed?.data, error: parsed?.error, headers: response.headers, text };
    const lostAfter = this.random.chance(profile.lostAfter ?? 0);
    this.simulation.log({ ...entry, status: response.status, ms: Date.now() - started, serverMs, code: result.error?.code, message: result.error?.message, ...(lostAfter && { lost: "answer" }) });
    this.simulation.inspect(this, method, path, result);
    if (lostAfter) throw new Lost("The connection dropped before the answer came back.");
    return result;
  }

  /** A person who tries again when nothing comes back, with the same request. */
  async call(method, path, options = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await this.once(method, path, options);
        // "Someone else changed this at the same time. Try again." So people do.
        if (result.status === 409 && /at the same time\. Try again/.test(result.error?.message) && attempt < 12) {
          this.simulation.count("toldToTryAgain");
          await wait(this.random.between(300, 2500));
          continue;
        }
        return result;
      } catch (error) {
        if (!(error instanceof Lost) || attempt >= 25) throw error;
        this.simulation.count("retriesAfterLostConnection");
        await wait(30 * (attempt + 1));
      }
    }
  }
  /** The usual path. Anything but success fails the simulation's step. */
  async must(method, path, options = {}) {
    const result = await this.call(method, path, options);
    if (result.status >= 300 || result.status === 0) throw new Error(`${method} ${path} answered ${result.status} ${result.error?.code ?? ""} ${result.error?.message ?? ""}`);
    return result.data;
  }
  async signIn(email, password = PASSWORD, scope = "cms") {
    const data = await this.must("POST", "/auth/sign-in", { body: { email, password, scope } });
    this.token = data.token;
    return data;
  }
}

export class Simulation {
  constructor({ id, blueprint, mood, logFile }) {
    Object.assign(this, { id, blueprint, mood, logFile, step: "start", checks: [], anomalies: [], counts: {}, lines: [], started: Date.now() });
    this.random = random(id);
  }
  log(entry) { this.lines.push(JSON.stringify(entry)); this.count("requests"); if (this.lines.length > 200) this.flush(); }
  flush() { if (this.lines.length) appendFileSync(this.logFile, this.lines.join("\n") + "\n"); this.lines = []; }
  count(name, by = 1) { this.counts[name] = (this.counts[name] ?? 0) + by; }
  /** Something the platform promised. `detail` says what was seen instead. */
  check(name, passed, detail) {
    this.checks.push({ step: this.step, name, passed: Boolean(passed), ...(passed ? {} : { detail: typeof detail === "string" ? detail : JSON.stringify(detail)?.slice(0, 900) }) });
    return Boolean(passed);
  }
  anomaly(kind, detail) { this.anomalies.push({ step: this.step, kind, detail: String(detail).slice(0, 700) }); }
  /** Looks at every answer, whatever the scenario was about. */
  inspect(person, method, path, { status, error, text }) {
    if (status >= 500 && !this.outage) this.anomaly("server_error", `${method} ${path} ${status} ${error?.code}: ${error?.message}`);
    if (status >= 400 && !error?.message) this.anomaly("no_message", `${method} ${path} ${status} ${text?.slice(0, 200)}`);
    const words = `${error?.message ?? ""} ${typeof error?.details === "object" ? JSON.stringify(error.details) : ""}`;
    if (/undefined|\[object|NaN\b|violates|relation "|syntax error|duplicate key|PGRST|TypeError|Cannot read/.test(words)) this.anomaly("technical_message", `${method} ${path} ${status}: ${words.slice(0, 300)}`);
    if (/postgres|service_role|select .* from|\/home\//i.test(text?.slice(0, 5000) ?? "") && status >= 400) this.anomaly("leaked_internals", text.slice(0, 300));
  }
  async run(name, work) {
    this.step = name;
    const before = Date.now();
    try { await work(); } catch (error) {
      this.checks.push({ step: name, name: "The step could be finished", passed: false, detail: `${error.message}\n${error.stack?.split("\n").slice(1, 3).join("\n")}` });
    }
    this.count("steps");
    (this.times ??= {})[name] = Date.now() - before;
  }
  result() {
    this.flush();
    const failed = this.checks.filter(({ passed }) => !passed);
    return { id: this.id, site: this.blueprint.name, kind: this.blueprint.kind, industry: this.blueprint.industry, mood: this.mood, ms: Date.now() - this.started,
      counts: this.counts, times: this.times, checks: this.checks.length, failed, anomalies: this.anomalies, passed: !failed.length && !this.anomalies.length };
  }
}
export const uuid = randomUUID;
