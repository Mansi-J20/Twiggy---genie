import type { ToolResult } from "@/lib/genie/tools";
import type { ToolName, ToolOutput } from "@/lib/mcp/contracts";

export type TracePart = { toolName: string; input?: unknown; output?: unknown; state: string };

const LABELS: Record<ToolName, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read a menu",
  add_to_cart: "Changed the cart",
  view_cart: "Checked the cart",
  preview_order: "Prepared the order",
  place_order: "Placed the order",
  track_order: "Checked the order",
  cancel_order: "Cancelled the order",
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function outcome(name: string, output: unknown): { text: string; refused: boolean } {
  const result = output as ToolResult | undefined;
  if (!result) return { text: "", refused: false };
  if (!result.ok) {
    const asked = result.error.code === "ADDITIONAL_CONFIRMATION_REQUIRED";
    return { text: asked ? "needs a second yes" : result.error.code.toLowerCase().replaceAll("_", " "), refused: true };
  }
  switch (name) {
    case "search_restaurants":
      return { text: count((result.data as ToolOutput<"search_restaurants">).total_restaurants, "restaurant"), refused: false };
    case "get_menu":
      return { text: (result.data as ToolOutput<"get_menu">).name, refused: false };
    case "add_to_cart":
    case "view_cart": {
      const cart = result.data as ToolOutput<"view_cart">;
      return { text: cart.items.length ? `${count(cart.items.length, "dish").replace("dishs", "dishes")}, ₹${cart.total}` : "empty", refused: false };
    }
    case "preview_order":
      return { text: `₹${(result.data as ToolOutput<"preview_order">).total}`, refused: false };
    default:
      return { text: (result.data as ToolOutput<"track_order">).status.toLowerCase().replaceAll("_", " "), refused: false };
  }
}

/** What Genie did, one readable line per tool call, with the raw data one click away. */
export function ToolTrace({ parts }: { parts: TracePart[] }) {
  return (
    <ol className="trace" aria-label="What Genie did">
      {parts.map((part, i) => {
        const done = part.state === "output-available";
        const failed = part.state === "output-error";
        const { text, refused } = outcome(part.toolName, part.output);
        return (
          <li key={i} className={refused || failed ? "refused" : done ? "done" : "running"}>
            <details>
              <summary>
                {refused ? `Tried: ${part.toolName.replaceAll("_", " ")}` : (LABELS[part.toolName as ToolName] ?? part.toolName)}
                {text && <span>{text}</span>}
              </summary>
              <pre>{JSON.stringify({ tool: part.toolName, input: part.input, result: part.output }, null, 2)}</pre>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
