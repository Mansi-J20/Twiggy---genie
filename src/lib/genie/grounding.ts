/**
 * Checks Genie's words against what the tools returned. In the first live eval the model offered
 * dishes and prices that do not exist after a search found nothing, so this is not left to the prompt.
 */

const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+/;
const AMOUNT = /₹\s*(\d[\d,]*)/g;
const PRICE_KEYS = new Set(["price", "unit_price", "line_total", "total", "budget", "max_price", "max_total"]);
const baseName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "").toLowerCase();
const amounts = (text: string) => [...text.matchAll(AMOUNT)].map((m) => Number(m[1]!.replaceAll(",", "")));

export class Facts {
  private prices = new Set<number>();
  private names = new Set<string>();

  /** Learns every price and name in a tool result or in the state the model was given. */
  learn(value: unknown, key = ""): void {
    if (Array.isArray(value)) value.forEach((entry) => this.learn(entry, key));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, v]) => this.learn(v, k));
    else if (typeof value === "number" && PRICE_KEYS.has(key)) this.prices.add(value);
    else if (typeof value === "string" && key === "name") this.names.add(baseName(value));
  }

  /** Amounts that were already said in the chat may be repeated. */
  learnText(text: string): void {
    for (const number of text.match(/\d[\d,]*/g) ?? []) this.prices.add(Number(number.replaceAll(",", "")));
  }

  /** True when every price in the line is known and a listed offer names a known dish. */
  supports(line: string): boolean {
    const found = amounts(line);
    if (found.some((amount) => !this.prices.has(amount))) return false;
    if (!LIST_ITEM.test(line) || found.length === 0) return true;
    const text = line.toLowerCase();
    return [...this.names].some((name) => text.includes(name));
  }
}

/** Keeps the model's explanation of why something is unavailable and drops its own suggestions. */
export function explanationOnly(text: string, facts: Facts): string {
  const lines = text.split("\n");
  const list = lines.findIndex((line) => LIST_ITEM.test(line));
  const prose = lines.slice(0, list < 0 ? undefined : list).join(" ");
  const kept = (prose.match(/[^.!?:]+[.!?:]+|[^.!?:]+$/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter((s) => s && !/[?:]$/.test(s) && !/\b(?:try|instead|alternatives?|how about|suggest|options?)\b/i.test(s) && facts.supports(s));
  return kept.slice(0, 2).join(" ") || "I couldn't find that for you.";
}
