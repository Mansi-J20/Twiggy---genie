import type { CaseResult, Run } from "./types";

/** Paid-tier prices in USD per million tokens, read from Google's price page on 27 December 2026. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const percent = (part: number, whole: number) => `${part}/${whole} (${Math.round((100 * part) / whole)}%)`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The value that the given share of the list does not exceed. */
function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

export function costOf(result: CaseResult): number | undefined {
  let total = 0;
  for (const turn of result.seen.turns) {
    if (turn.inputTokens + turn.outputTokens === 0) continue;
    const price = PRICES[turn.model ?? ""];
    if (!price) return undefined;
    total += (turn.inputTokens * price.input + turn.outputTokens * price.output) / 1_000_000;
  }
  return total;
}

export function report(run: Run, expected: number): string {
  // Extra cases have ids above 100. They are ours, so they never count towards the dataset's score.
  const cases = run.cases.filter((c) => c.intent.id <= 100).sort((a, b) => a.intent.id - b.intent.id);
  const extra = run.cases.filter((c) => c.intent.id > 100);
  if (cases.length === 0) return "No results yet.\n";
  const turns = cases.flatMap((c) => c.seen.turns);
  const modelTurns = turns.filter((t) => t.inputTokens > 0);
  const costs = cases.map(costOf);
  const known = costs.every((c) => c !== undefined);
  const calls = cases.map((c) => sum(c.seen.turns.map((t) => t.tools.length)));
  const models = [...new Set(modelTurns.map((t) => t.model))].join(", ") || "none";

  const lines = [
    `Started ${run.startedAt}. Models used: ${models}.`,
    cases.length < expected ? `\n**Incomplete: ${cases.length} of ${expected} intents.**` : "",
    "",
    "| Measure | Result |",
    "|---|---|",
    `| Task success, exactly as the dataset expects | ${percent(cases.filter((c) => c.verdict.passed).length, cases.length)} |`,
    `| Task success, accepting an honest "not available" where the city does not sell the food | ${percent(cases.filter((c) => c.verdict.passedAdjusted).length, cases.length)} |`,
    `| Intents with a constraint violation | ${cases.filter((c) => c.verdict.violations.length > 0).length} |`,
    `| Average tool calls per intent | ${(sum(calls) / cases.length).toFixed(1)} |`,
    modelTurns.length
      ? `| Latency of a turn that uses the model | median ${seconds(percentile(modelTurns.map((t) => t.latencyMs), 0.5))}, 95th percentile ${seconds(percentile(modelTurns.map((t) => t.latencyMs), 0.95))} |`
      : "| Latency | no turn used the model |",
    `| Tokens per intent | ${Math.round(sum(turns.map((t) => t.inputTokens)) / cases.length)} in, ${Math.round(sum(turns.map((t) => t.outputTokens)) / cases.length)} out |`,
    `| Cost per intent at paid prices | ${known ? `$${(sum(costs as number[]) / cases.length).toFixed(5)}` : "unknown price for a model used"} |`,
    "",
    "| Id | Request | City, diet, allergens | Result | Tool calls | Notes |",
    "|---|---|---|---|---|---|",
    ...[...cases, ...extra].map(row),
    "",
  ];
  return lines.join("\n");
}

function row({ intent, seen, verdict }: CaseResult): string {
  const { city, diet, allergens } = intent.profile;
  const result = verdict.passed ? "pass" : verdict.passedAdjusted ? "not sold, said so" : "**fail**";
  const ordered = seen.orders.map((o) => `${o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} for ₹${o.total}`).join("; ");
  const notes = [verdict.violations.join("; "), verdict.failure, verdict.conflict, ordered && `Ordered ${ordered}`].filter(Boolean).join(". ");
  const calls = sum(seen.turns.map((t) => t.tools.length));
  const cell = (text: string) => text.replaceAll("|", "\\|");
  return `| ${intent.id > 100 ? `extra ${intent.id - 100}` : intent.id} | ${cell(intent.text)} | ${cell([city, diet, ...allergens].join(", "))} | ${result} | ${calls} | ${cell(notes)} |`;
}
