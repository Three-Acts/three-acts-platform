// node simulations/run.mjs [first] [last] [at once]. Each number is one website
// with its own people, habits and network. The same number replays the same one.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { blueprints } from "./blueprints.mjs";
import { networks, Person, random, Simulation, wait } from "./client.mjs";
import * as steps from "./scenarios.mjs";

const [from = 1, to = blueprints.length, width = 6] = process.argv.slice(2).map(Number);
const run = process.env.RUN ?? Date.now().toString(36);
const folder = `${process.env.LAB_DIR ?? "/tmp/three-acts-lab"}/runs/${run}`;
mkdirSync(folder, { recursive: true });
const shared = new Simulation({ id: "agency", blueprint: {}, mood: {}, logFile: `${folder}/steps.jsonl` });
const owner = new Person(shared, { name: "agency", address: "10.255.0.1" });
await owner.signIn("owner@agency.example");

const names = Object.keys(networks);
const waiting = Array.from({ length: to - from + 1 }, (_, i) => from + i);
let previous;
async function simulate(number) {
  const blueprint = blueprints[(number - 1) % blueprints.length];
  const round = Math.floor((number - 1) / blueprints.length);
  const pick = random(`mood${number}`);
  const network = names[(number + round) % names.length];
  const mood = { network, visitorNetwork: names[(number * 5 + round) % names.length], agencyNetwork: ["fibre", "office", "flaky"][number % 3], clicks: pick.chance(0.5) ? "double" : "once", flood: pick.chance(0.4), archive: pick.chance(0.35), copy: pick.chance(0.35) };
  const sim = new Simulation({ id: `${run}${String(number).padStart(3, "0")}`, blueprint, mood, logFile: `${folder}/steps.jsonl` });
  sim.number = number;
  try {
    await steps.setUp(sim, owner);
    if (!sim.editor) throw new Error("The website could not be set up.");
    await steps.writeContent(sim);
    await steps.goLive(sim);
    await steps.boundaries(sim, previous);
    await steps.enquiries(sim);
    await steps.bookings(sim);
    await steps.members(sim);
    await steps.shop(sim);
    await steps.switches(sim);
    await steps.lifecycle(sim);
    await steps.lastLook(sim);
    previous = sim;
  } catch (error) { sim.checks.push({ step: sim.step, name: "The simulation could go on", passed: false, detail: String(error.stack).slice(0, 600) }); }
  const result = sim.result();
  appendFileSync(`${folder}/results.jsonl`, JSON.stringify({ number, ...result }) + "\n");
  console.log(`${result.passed ? "ok  " : "LOOK"} ${number} ${blueprint.name} (${blueprint.kind}) ${mood.network}/${mood.visitorNetwork} ${Math.round(result.ms / 1000)}s, ${result.checks} checks, ${result.failed.length} failed, ${result.anomalies.length} odd`);
}
await Promise.all(Array.from({ length: width }, async (_, i) => { await wait(i * 700); while (waiting.length) await simulate(waiting.shift()); }));
shared.flush();
console.log(folder);
