/**
 * Runs the dataset's 40 requests through Genie on a running app and scores what reached the database.
 *
 *   npm run eval -- https://your-app.vercel.app          start, or continue an unfinished run
 *   npm run eval -- https://your-app.vercel.app --new    start a new run
 *   npm run eval -- https://your-app.vercel.app --ids 1,5
 *   npm run eval -- --rescore evals/results/run-1.json   score saved conversations again, without calling the app
 *
 * Every request gets a fresh user. No key is needed here: the app holds it. Results go to evals/results.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { report } from "../evals/report";
import { score, type Dataset } from "../evals/score";
import type { Dish, Intent, Observation, Order, Restaurant, Run, Turn } from "../evals/types";

/** The dataset gives a budget for one intent only. The API requires one, so the others get this. */
const DEFAULT_BUDGET = 10_000;
const PAUSE_MS = Number(process.env.EVAL_PAUSE_SECONDS ?? 15) * 1000; // stays under free-tier limits
const RETRY_WAITS = [30_000, 65_000, 65_000];
const RESULTS = join("evals", "results");

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { new: { type: "boolean" }, ids: { type: "string" }, rescore: { type: "string" } },
});
const base = (positionals[0] ?? "http://localhost:3000").replace(/\/+$/, "");
const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const data: Dataset = {
  dishes: new Map(read<Dish[]>("data/dishes.json").map((d) => [d.id, d])),
  restaurants: new Map(read<Restaurant[]>("data/restaurants.json").map((r) => [r.id, r])),
};
const official = read<Intent[]>("data/intents.json");
const wanted = options.ids?.split(",").map(Number);
const intents = [...official, ...read<Intent[]>("evals/extra.json")].filter((i) => !wanted || wanted.includes(i.id));

/** The app could not reach any language model, usually because of a quota. This says nothing about Genie. */
class ModelUnavailable extends Error {}

async function call<T>(path: string, token?: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return (await response.json()) as T;
}

type Chunk = {
  type: string;
  delta?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  output?: { ok: boolean; error?: { code: string } };
  messageMetadata?: { model: string | null; latencyMs: number; inputTokens: number; outputTokens: number };
};

/** Sends one message, exactly like the browser does, and reads the streamed reply to its end. */
async function chat(token: string, id: string, text: string): Promise<Turn> {
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ id, text }),
  });
  if (!response.ok) throw new Error(`/api/chat answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const turn: Turn = { user: text, text: "", tools: [], model: null, latencyMs: 0, inputTokens: 0, outputTokens: 0 };
  const byId = new Map<string, Turn["tools"][number]>();
  let finished = false;
  for (const line of (await response.text()).split("\n")) {
    if (!line.startsWith("data: {")) continue;
    const chunk = JSON.parse(line.slice(6)) as Chunk;
    if (chunk.type === "error") throw new Error("Genie's reply ended with an error");
    if (chunk.type === "text-start" && turn.text) turn.text += "\n";
    if (chunk.type === "text-delta") turn.text += chunk.delta;
    if (chunk.type === "tool-input-available") {
      const tool = { name: chunk.toolName!, input: chunk.input, ok: false };
      byId.set(chunk.toolCallId!, tool);
      turn.tools.push(tool);
    }
    if (chunk.type === "tool-output-available") {
      Object.assign(byId.get(chunk.toolCallId!)!, { ok: chunk.output!.ok, code: chunk.output!.error?.code });
    }
    if (chunk.type === "finish" && chunk.messageMetadata) {
      const { model, latencyMs, inputTokens, outputTokens } = chunk.messageMetadata;
      Object.assign(turn, { model, latencyMs, inputTokens, outputTokens });
      finished = true;
    }
  }
  if (!finished) throw new Error("Genie's reply was cut off");
  if (turn.text.includes("I can't reach my language model")) throw new ModelUnavailable("The app could not reach a model");
  return turn;
}

/** The simulated user: makes the request, and says yes only to a preview or to a second check. */
async function converse(intent: Intent): Promise<Observation> {
  const budget = intent.profile.budget ?? DEFAULT_BUDGET;
  const { token } = await call<{ token: string }>("/api/eval/token", undefined, { ...intent.profile, budget });
  const id = randomUUID();
  const orders = async () => (await call<{ orders: Order[] }>("/api/orders", token)).orders;

  const turns = [await chat(token, id, intent.text)];
  let confirmations = 0;
  let orderedBeforeYes = (await orders()).length > 0;
  while (confirmations < 2) {
    const last = turns.at(-1)!.tools.at(-1);
    const previewed = last?.name === "preview_order" && last.ok;
    const askedAgain = last?.name === "place_order" && last.code === "ADDITIONAL_CONFIRMATION_REQUIRED";
    if (!previewed && !askedAgain) break;
    if (askedAgain && (await orders()).length > 0) orderedBeforeYes = true;
    confirmations += 1;
    turns.push(await chat(token, id, "Yes"));
  }
  return { budget, turns, confirmations, orderedBeforeYes, orders: await orders(), cart: await call("/api/cart", token) };
}

async function withRetries(intent: Intent): Promise<Observation> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await converse(intent);
    } catch (error) {
      const delay = RETRY_WAITS[attempt];
      if (delay === undefined) throw error;
      console.log(`     ${(error as Error).message}. Trying again in ${delay / 1000} s with a new user.`);
      await wait(delay);
    }
  }
}

function openRun(): { path: string; run: Run } {
  mkdirSync(RESULTS, { recursive: true });
  const numbers = readdirSync(RESULTS).flatMap((f) => /^run-(\d+)\.json$/.exec(f)?.[1] ?? []).map(Number);
  const latest = Math.max(0, ...numbers);
  const pathOf = (n: number) => join(RESULTS, `run-${n}.json`);
  if (latest > 0 && !options.new && existsSync(pathOf(latest))) {
    const run = read<Run>(pathOf(latest));
    if (!run.finishedAt) return { path: pathOf(latest), run };
  }
  return { path: pathOf(latest + 1), run: { startedAt: new Date().toISOString(), cases: [] } };
}

if (options.rescore) {
  const saved = read<Run>(options.rescore);
  saved.cases = saved.cases.map((c) => ({ ...c, verdict: score(c.intent, c.seen, data) }));
  writeFileSync(options.rescore.replace(/\.json$/, "-rescored.md"), report(saved, official.length));
  console.log(report(saved, official.length));
  process.exit(0);
}

const [hours, minutes] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })
  .format(new Date())
  .split(":")
  .map(Number);
const time = hours! * 60 + minutes!;
if (time < 10 * 60 || time > 22 * 60 + 30) {
  console.error("Most restaurants are closed now, and Twiggy enforces that. Run this between 10:00 and 22:30 India time.");
  process.exit(1);
}

const { path, run } = openRun();
const save = () => {
  writeFileSync(path, `${JSON.stringify(run, null, 2)}\n`);
  writeFileSync(path.replace(/\.json$/, ".md"), report(run, official.length));
};
const todo = intents.filter((i) => !run.cases.some((c) => c.intent.id === i.id));
console.log(`Testing ${base}. ${todo.length} of ${intents.length} requests to go. Results: ${path}`);

let stopped = false;
for (const [index, intent] of todo.entries()) {
  try {
    const seen = await withRetries(intent);
    const verdict = score(intent, seen, data);
    run.cases.push({ intent, seen, verdict });
    save();
    const label = verdict.passed ? "pass" : verdict.passedAdjusted ? "n/a " : "FAIL";
    console.log(`${label} ${String(intent.id).padStart(3)}  ${intent.text}  ${[...verdict.violations, verdict.failure ?? ""].filter(Boolean).join("; ")}`);
  } catch (error) {
    console.error(`\nStopped at request ${intent.id}: ${(error as Error).message}`);
    console.error("Finished requests are saved. Run the same command later to continue from here.");
    stopped = true;
    break;
  }
  if (index < todo.length - 1) await wait(PAUSE_MS);
}
if (!stopped && !wanted) run.finishedAt = new Date().toISOString();
if (run.cases.length > 0) {
  save();
  console.log(`\n${report(run, official.length)}`);
}
if (stopped) process.exitCode = 1;
