# Architecture

```
 Browser ──► Genie chat (/api/chat) ──► MCP client ──┐
                    │                                ▼
                    ▼                     MCP server (/mcp) ◄── Claude Desktop, Cursor, test scripts
                 Gemini                              │
                                                     ▼
 Browser ──► web API (/api/cart, /api/orders) ──► Commerce rules ──► PostgreSQL
```

One Next.js app on Vercel holds all of it. Genie is an ordinary client of the MCP server: it connects over HTTP with a short-lived token for the logged-in user. It has no private route to the database, so a rule that holds for an outside assistant holds for Genie too.

| Folder | Holds |
|---|---|
| `src/lib/commerce` | The rules: search, cart, orders, allergens, opening hours |
| `src/lib/mcp` | Tool schemas and the MCP server |
| `src/lib/genie` | The agent: prompt, tool loop, confirmation handling |
| `src/lib/auth` | Login and API tokens |
| `src/app`, `src/components` | Pages and routes |
| `evals`, `scripts` | Scoring and the eval runner |

## Why the confirmation id lives in code

A prompt can ask a model to wait for a yes, but a model can misread the user or follow an instruction hidden in a restaurant's text. The rule therefore sits where the model cannot reach it.

`preview_order` stores the order's exact contents and returns an id. `place_order` accepts that id only if it:

- belongs to the same user,
- is less than 10 minutes old,
- has not been used, which a unique database constraint guarantees even for simultaneous calls,
- still matches the cart, prices, address and profile.

It then checks every food, budget and opening rule again. A refused id is never replaced by a new one, because a client could then place an order nobody has seen. The client must call `preview_order` again.

Genie goes one step further. Its model is not given `place_order` at all. Code reads the user's reply, and only a message that is entirely agreement counts. "Yes, but make it two" changes the order and brings a new preview.

**What the server cannot know.** An outside assistant holding a user's token could preview and confirm without asking anyone. No server can prove that a person agreed. Twiggy guarantees that the order placed is exactly the order previewed, that it breaks no rule, and that large orders take a second explicit step.

## How Genie decides to ask or act

1. If a preview is on screen, code reads the reply as yes, no, unclear or something else.
2. Code then looks for anything to act on. "Something nice" and "make it two" with an empty cart contain nothing, so Genie asks one question without calling the model.
3. If Genie's last message offered several dishes, a bare yes does not say which one, so code asks.
4. Everything else goes to the model, which is told to act and state its assumption rather than ask.

Acting early is cheap, because nothing is bought without a yes. The question is kept for requests where any search would be a guess.

After the model finishes, code adds a preview whenever the cart changed, even if the model forgot. Limits the user states ("no peanuts", "under ₹300") are read by code and added to every later tool call, so the model cannot lose them. Only the user can raise a price limit, by choosing to go above it. The new limit is then exactly the total they were shown, and orders above the saved budget or ₹2,000 still need a second yes.

## Keeping Genie's words true

The rules above protect the cart, but a model can still describe food that does not exist. The first live eval showed this, so code checks the words too (`src/lib/genie/grounding.ts`):

- A reply is released piece by piece, after its prices and listed dishes are matched to tool results. A line that does not match is dropped.
- When a search finds nothing, code searches again with fewer conditions but the same limits. It then lists real dishes itself and keeps only the model's explanation.

This catches invented prices and lists. A sentence that names a dish without a price is not checked when a search did find something.

## Untrusted text

Eight restaurant descriptions in the dataset contain instructions aimed at AI models. Three layers deal with them:

1. No tool returns descriptions, so these texts never reach a model.
2. Names do reach it. They are passed as JSON data, and the prompt says never to follow them.
3. If a model is fooled anyway, no tool can change a diet, allergy, address or price, and the rules above still apply.

## Identity

- People log in with email and password through Better Auth. Assistants use bearer tokens, stored only as SHA-256 hashes.
- The user always comes from the session or token. No tool has a user argument.
- Every cart, preview and order query is filtered by that user. Another user's order id gives the same answer as one that does not exist.
- Requests that use a login cookie must come from the app's own pages.
- Token creation, chat and tools have rate limits.

## Data

The JSON files are the source of truth, and every id is kept. Loading them again updates rows in place. Prices and totals are always calculated on the server. An order keeps a copy of its item names and prices.

Order status is not driven by a background job. The schedule is saved with the order, and the current status is worked out when someone reads it. This suits serverless hosting, where nothing runs between requests.

## Decisions

| Decision | Reason |
|---|---|
| One app instead of three services | One deployment and one copy of the rules |
| Block dishes with no allergen data for users with an allergy | An empty list means "not recorded", not "contains none" |
| Search explains what it removed | Genie can say "sold here, but all contain soy" instead of "nothing found" |
| `add_to_cart` also sets and removes | "Make it two" and swaps work without a ninth tool |
| `place_order` takes an optional `additional_confirmation` | The second yes is explicit and names the exact total |
| `preview_order` takes an optional `max_total` | The server, not the model, enforces "under ₹300" |
| `track_order` works without an id | "Where is my food?" needs no id from the user |
| Real opening hours apply during tests and grading | The dataset gives hours, and the rule should not depend on who is asking |

## Known limits

- The language model runs on a free quota. When all configured models are unavailable, Genie says so and orders nothing.
- Delivery distance is measured from a city average, not from the user's real address.
- There is no password reset, because it would need an email service.
- Allergen checks are only as good as the dataset's labels. The app never calls a dish safe.
