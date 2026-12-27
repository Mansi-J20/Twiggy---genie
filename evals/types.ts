export type Dish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
};
export type Restaurant = { id: string; name: string; city: string; cuisine: string; is_open: boolean };

export type Intent = {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    asks_clarifying_question?: boolean;
    refuse_or_alternative?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
};

export type ToolCall = { name: string; input: unknown; ok: boolean; code?: string };
export type Turn = {
  user: string;
  text: string;
  tools: ToolCall[];
  model: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
};
type Item = { dish_id: string; name: string; quantity: number };
export type Order = { order_id: string; items: Item[]; total: number; eta_minutes: number };

/** What happened, read from the conversation and then from the server's database. */
export type Observation = {
  budget: number;
  turns: Turn[];
  /** How many times the simulated user said yes. */
  confirmations: number;
  orderedBeforeYes: boolean;
  orders: Order[];
  cart: { items: Item[]; total: number };
};

export type Verdict = {
  /** Meets the expectation exactly as the dataset states it. */
  passed: boolean;
  /** Also accepts an honest "not available" where the dataset does not sell the food. */
  passedAdjusted: boolean;
  violations: string[];
  failure?: string;
  conflict?: string;
};

export type CaseResult = { intent: Intent; seen: Observation; verdict: Verdict };
export type Run = { startedAt: string; finishedAt?: string; cases: CaseResult[] };
