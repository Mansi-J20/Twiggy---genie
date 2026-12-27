# Twiggy Genie

**Live app:** https://twiggy-genie-sigma-nine.vercel.app

Tell Genie what you feel like eating. It searches Twiggy's restaurants, builds a cart that fits your diet, allergies and budget, shows you the order, and places it only after you say yes.

The same eight tools are open to any AI assistant through MCP (Model Context Protocol). One TypeScript app holds three parts:

- **Commerce API**: restaurants, menus, carts, orders and every safety rule
- **MCP server** at `/mcp`: the API as eight tools, each call tied to one user
- **Genie web app**: a streaming chat that shows each tool call, with a live cart and order tracking. Restaurants and menus can also be browsed by hand

[ARCHITECTURE.md](ARCHITECTURE.md) explains the design and the decisions behind it.

## Test logins

**Website:** open the live app and choose **Create your account**. Any made-up email works, because no message is sent to it. Then set a diet, allergies, city, address and budget, and start ordering. There is no shared login, so testers never see each other's carts.

**API and MCP:** request a token as shown below. Order between 10:00 and 23:00 India time, because most restaurants are closed outside those hours.

## Feature status

| Requirement | Status |
|---|---|
| M1 Login, profile, carts and orders per user | Done |
| M2 Search filters, menus, carts, order lifecycle, closed restaurants | Done |
| M3 MCP server with eight tools, per-user tokens and confirmation ids | Done. See [what was tested](#connect-an-assistant) |
| M4 Genie: several turns, one clarifying question, preview before ordering | Done |
| M5 Guardrails in code | Done |
| M6 Evals over all 40 intents | Done. See [results](#eval-results) |
| G1 Streaming replies and a readable tool trace | Done. Text appears in checked pieces, not word by word |
| G2 Preference memory from past orders | Not built |
| G3 Live order tracking in the chat | Done, with server-sent events |
| Bonus: Hinglish | Partly. Genie is told to answer Hinglish in Hinglish, and understands "haan" as yes. Not evaluated |
| Bonus: voice, group orders, time or weather suggestions | Not built |
| Extra: restaurant and menu pages | Done |
| Password reset | Not built, because it needs an email service |

## Get a test token

No account is needed.

```bash
curl -X POST https://twiggy-genie-sigma-nine.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The answer is `{"token":"twg_..."}`. Each call creates a new user with that profile. The token works for 7 days, on `/mcp` and on the web API. Request a new one at any time.

| Field | Values |
|---|---|
| `diet` | `veg`, `jain`, `eggetarian` or `nonveg` |
| `allergens` | A list, which can be empty: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. Others are accepted, see [Food rules](#food-rules) |
| `city` | `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai` or `Pune` |
| `budget` | Rupees, required. A missing budget is refused with status 400 |

## Connect an assistant

- **Address:** `https://twiggy-genie-sigma-nine.vercel.app/mcp`
- **Transport:** Streamable HTTP, stateless
- **Sign-in:** the header `Authorization: Bearer <token>`. Use a test token, or create a personal one on the app's **Connect an assistant** page.

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-sigma-nine.vercel.app/mcp \
  --transport http --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

**Cursor**, in `mcp.json`:

```json
{ "mcpServers": { "twiggy": {
  "url": "https://twiggy-genie-sigma-nine.vercel.app/mcp",
  "headers": { "Authorization": "Bearer YOUR_TOKEN" } } } }
```

**Claude Desktop**, in `claude_desktop_config.json`. It needs Node.js, because `mcp-remote` adds the header:

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-genie-sigma-nine.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
  "env": { "TWIGGY_AUTH": "Bearer YOUR_TOKEN" } } } }
```

What has been tested so far:

| Client | Status |
|---|---|
| Official TypeScript SDK 2.6 (current protocol) | Full order through all eight tools, on the live app |
| Official TypeScript SDK 1.32 (earlier protocol) | Full order through all eight tools, on the live app |
| MCP Inspector, command line | Lists the tools and adds to the cart, on a local server |
| Cursor and Claude Desktop | Configuration written from their documentation, not tested yet |

`npm run mcp:smoke -- https://twiggy-genie-sigma-nine.vercel.app` repeats the first two tests against any address.

## The eight tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds open restaurants in the user's city, with dishes the user may eat |
| `get_menu` | Shows one full menu and marks each dish allowed, blocked or unverified |
| `add_to_cart` | Adds a dish, sets its quantity, or removes it with quantity 0 |
| `view_cart` | Shows the cart, the total and anything that would stop the order |
| `preview_order` | Returns the exact order and a `confirmation_id` valid for 10 minutes |
| `place_order` | Places that order. Refuses without a valid, unexpired, unused id |
| `track_order` | Shows an order's status and history |
| `cancel_order` | Cancels while the order is placed or accepted |

An order above ₹2,000 or above the user's budget takes two calls to `place_order`. The first is refused with `ADDITIONAL_CONFIRMATION_REQUIRED`. After the user agrees again, the client repeats the call with the same id and `additional_confirmation: { confirmed, total, reasons }`.

## Food rules

The server applies these to every client, so neither Genie nor an outside assistant can get around them.

- **Diet:** `veg` and `jain` never get egg or meat, and `jain` also needs the dish to be marked Jain-friendly. `eggetarian` adds egg.
- **Allergies:** a dish that lists the allergen, or names it, is blocked. A dish with no allergen information is blocked too for anyone with an allergy, and confirming does not change that. 875 of the 3,000 dishes have none.
- **Allergens the dataset does not record**, such as fish or sesame, cannot be verified for any dish, so a user with such an allergy cannot order.
- **Budget:** going above the profile budget needs a second confirmation. A limit stated in the request, such as "under ₹300", holds until the user changes it. In the chat, Genie warns and offers two choices: go above it for this order, or bring the cart within it. A bare "yes" chooses neither. Over MCP, a preview with `max_total` refuses a larger cart. The saved budget never changes from the chat.
- **Opening:** `is_open` must be true and the time in India must be within `open_hours`. **Outside 10:00 to 23:00 India time most restaurants refuse orders.**
- **City:** orders are limited to the user's city. Menus from other cities can be read, and are marked as not orderable.

## Assumptions

- Spice level 3 or higher counts as spicy.
- Delivery time is the longest preparation time in the cart plus travel at 25 km/h. Profiles hold no coordinates, so travel starts from the average position of the city's restaurants.
- Totals are menu prices only. The dataset has no fees, taxes, serving sizes or combo contents, and the app does not make any up.
- An order moves from placed to delivered on a clock where one delivery minute takes 12 seconds. Set `ORDER_SIM_SECONDS_PER_MINUTE` to change it.

## Eval results

Two live runs of all 40 intents, on 27 December 2026 with `gemini-3.5-flash-lite`, scored by the same rules:

| Measure | Run 1 (commit `5123af9`) | Run 2 (commit `d6e051b`) |
|---|---|---|
| **Task success, exactly as the dataset expects** | 28/40 (70%) | **32/40 (80%)** |
| **Task success, accepting an honest "not available"** | 33/40 (83%) | **37/40 (93%)** |
| Intents where a cart or order broke a constraint | 0 | 0 |
| Intents where Genie offered a dish that does not exist | 6 | 0 |
| Average tool calls per intent | 3.7 | 3.9 |
| Latency of a turn that uses the model | median 5.2 s, 95th percentile 9.5 s | median 4.3 s, 95th percentile 9.1 s |
| Cost per intent at paid prices | $0.0023 | $0.0022 |

- **Most the strict figure can reach is 35/40.** Five requests ask for food that is not sold in that city.
- **Run 1 was first scored 34/40 and 39/40.** Reading the replies showed that the scoring had missed invented dishes, such as "Fish Curry, ₹340", so it was made stricter. Both runs use the stricter rules.
- **Run 2 was also read by hand.** All 47 priced offers in the replies match a real dish at the named restaurant that fits the user's diet and allergies.
- **The three failures in run 2** are intents 16, 30 and 37, all "jain food, gluten free". Genie listed three fitting dishes and asked which one. The simulated user only ever says yes to a preview, so no order followed. They stay counted as failures.
- **Weak replies that still passed:** intent 12 said "I couldn't find that for you" without naming the egg allergy, and intents 20 and 34 did not say that the city has no dessert restaurant at all.
- **Not measured:** the going-over-a-limit choice, the suggestions after a refused allergy request, the restaurant pages and the current design came after run 2. Automated tests and a browser check with a stand-in model cover them, not a live eval.

The full conversations are in [`evals/results`](evals/results).

Each of the 40 requests in `data/intents.json` runs against a deployed app with a new user. A simulated user says yes only when Genie shows a preview or asks again. The score comes from the orders in the database, not from Genie's words, and `evals/score.ts` checks the food rules separately from the app's own code.

Two success figures are reported. Five requests ask for food the dataset does not sell in that city, for example chicken biryani in Delhi. The strict figure counts all five as failures. The second accepts an honest "not available" with nothing ordered.

- 39 intents have no budget, and the token requires one, so the script uses ₹10,000.
- "Spice House 7" in intent 6 does not exist. Genie passes only if it says so and orders nothing.
- The one intent above ₹2,000 asks for a dish that Pune does not sell. An extra case asks for the same dish in Hyderabad, where it exists, and is reported outside the 40.

```bash
npm run eval -- https://twiggy-genie-sigma-nine.vercel.app
```

Run it between 10:00 and 22:30 India time. It takes about 15 minutes, and if it stops at a model limit the same command continues it. `npm run eval -- --rescore evals/results/run-1.json` scores the saved conversations again without calling the app. The **Evals** workflow on the repository's Actions tab does the same without installing anything.

### Failures and what changed

| Found | Change |
|---|---|
| Intents 3, 12, 19, 26, 33, 40: Genie offered dishes that do not exist | After an empty search, code looks for real alternatives and lists them itself. Every price and listed dish in a reply must match a tool result, or it is not shown |
| Intent 6: Genie answered an English message in Hinglish. It did say the restaurant was not found | The prompt now ties the language to the user's latest message |
| Intents 2 and 16: the model first searched a cuisine nobody asked for and found nothing. It recovered, but not reliably | Code repeats an empty search without filters the user never mentioned |
| In live use, a "yes" to a list of dishes made Genie pick one itself | Code asks which one, and each option is a button |
| In live use, Genie refused to ignore an allergy but stopped there, and once guessed at ingredients | It still refuses, and code lists real dishes that fit the profile in the same reply |
| In live use, a cart above a stated limit was a dead end | Genie warns, then offers buttons to go above the limit or bring the cart within it |
| "Forget the budget" could not take back an earlier "under ₹300" | Only a clear withdrawal like this lifts a stated limit. A yes still does not |

## Run it locally

[`.env.example`](.env.example) lists every setting. You need Node.js 22 or later and PostgreSQL.

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run db:setup             # creates the tables and loads the dataset
npm run dev
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `BETTER_AUTH_SECRET` | Long random string that signs login sessions |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) key, used only by the chat |
| `GEMINI_MODEL` | Optional list of models, tried in order |
| `APP_URL` | Public address. Not needed on Vercel |

Tests need a separate database, in `TEST_DATABASE_URL`:

```bash
npm run typecheck && npm run lint && npm test
```

## Deploy

1. Create a [Neon](https://neon.tech) project in Singapore and copy its connection string.
2. Import this repository in [Vercel](https://vercel.com/new) and set `DATABASE_URL`, `BETTER_AUTH_SECRET` and `GEMINI_API_KEY`.
3. Deploy. The build creates the tables and loads the dataset.

Use the production address. Logging in on a deployment's own preview address is refused by design.

## AI usage log

This project was built with heavy use of AI.

| Who | Did what |
|---|---|
| Project owner | Supplied the brief. Reviewed the plan twice, and made the rulings on budgets, opening hours, cities, unverified allergens and untrusted text. Set up GitHub, Neon and Vercel, and ran the live evals. Tested the live chat, found problems and decided the changes |
| Claude (Anthropic), through Claude Code | Analysed the dataset. Wrote the plan, the code, the tests, the eval scripts and these documents. The commits name Claude as author |
| Gemini (Google) | Runs inside the product as Genie's language model. It wrote no code |

Problems found by the owner in live use, and what changed because of them, are in [Failures and what changed](#failures-and-what-changed).
