import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb, schema, type Tx } from "@/lib/db";
import type { SnapshotItem } from "@/lib/db/schema";
import { clearCart, describeCart, HIGH_VALUE_LIMIT, lockCart, readCart, type CartState } from "./cart";
import { plain } from "./catalog";
import { now } from "./clock";
import { CommerceError } from "./errors";
import { canCancel, dueStages, planDelivery } from "./simulator";

export const CONFIRMATION_MINUTES = 10;

const newId = (prefix: string) => `${prefix}_${randomBytes(18).toString("base64url")}`;

/** Everything a confirmation is tied to. If any of it changes, the confirmation stops matching. */
function fingerprint(state: CartState): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        restaurant: state.restaurant?.id,
        items: state.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]).sort(),
        total: state.total,
        city: state.profile.city,
        address: state.profile.address,
        reasons: state.reasons,
        avoid: state.cart.avoidAllergens,
        vegOnly: state.cart.vegOnly,
      }),
    )
    .digest("hex");
}

function assertOrderable(state: CartState): void {
  if (state.lines.length === 0) throw new CommerceError("CART_EMPTY", "The cart is empty.");
  const [problem] = state.problems;
  if (problem) throw new CommerceError(problem.code, problem.message, { problems: state.problems });
}

export async function previewOrder(userId: string, maxTotal?: number) {
  return getDb().transaction(async (tx) => {
    await lockCart(tx, userId);
    const state = await readCart(tx, userId);
    assertOrderable(state);
    if (maxTotal !== undefined && state.total > maxTotal) {
      throw new CommerceError(
        "MAX_TOTAL_EXCEEDED",
        `The cart totals ₹${state.total}, above the ₹${maxTotal} limit for this request. Change the cart. Confirming cannot override this limit.`,
        { total: state.total, max_total: maxTotal },
      );
    }

    const createdAt = now();
    const expiresAt = new Date(createdAt.getTime() + CONFIRMATION_MINUTES * 60_000);
    const cart = describeCart(state);
    const items: SnapshotItem[] = cart.items.map(({ dish_id, name, quantity, unit_price, line_total }) => ({
      dish_id,
      name,
      quantity,
      unit_price,
      line_total,
    }));
    const id = newId("cnf");
    await tx.insert(schema.orderPreviews).values({
      id,
      userId,
      fingerprint: fingerprint(state),
      items,
      total: state.total,
      address: state.profile.address,
      reasons: state.reasons,
      createdAt,
      expiresAt,
    });
    return {
      confirmation_id: id,
      expires_at: expiresAt.toISOString(),
      restaurant: cart.restaurant!,
      items,
      total: state.total,
      budget: state.profile.budget,
      delivery_address: state.profile.address,
      eta_minutes: state.etaMinutes,
      extra_confirmation_reasons: state.reasons,
      next_step:
        state.reasons.length === 0
          ? "Show this to the user. Call place_order with confirmation_id only after they clearly say yes."
          : "Show this to the user and get a clear yes. place_order will then ask for a second, explicit confirmation because of extra_confirmation_reasons.",
    };
  });
}

export type AdditionalConfirmation = { confirmed: boolean; total: number; reasons: string[] };

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export async function placeOrder(userId: string, confirmationId: string, extra?: AdditionalConfirmation) {
  const outcome = await getDb().transaction(async (tx) => {
    // The cart lock makes simultaneous calls run one after the other.
    await lockCart(tx, userId);
    const [preview] = await tx
      .select()
      .from(schema.orderPreviews)
      .where(and(eq(schema.orderPreviews.id, confirmationId), eq(schema.orderPreviews.userId, userId)))
      .for("update");
    if (!preview) {
      throw new CommerceError("CONFIRMATION_INVALID", "This confirmation id is not valid. Call preview_order first.");
    }
    if (preview.usedAt) {
      const [order] = await tx
        .select({ id: schema.orders.id })
        .from(schema.orders)
        .where(eq(schema.orders.previewId, preview.id));
      throw new CommerceError("CONFIRMATION_USED", "This confirmation id was already used. No new order was created.", {
        order_id: order?.id,
      });
    }
    const at = now();
    if (preview.expiresAt <= at) {
      throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again.");
    }

    const state = await readCart(tx, userId);
    assertOrderable(state);
    if (fingerprint(state) !== preview.fingerprint) {
      throw new CommerceError(
        "CONFIRMATION_STALE",
        "The cart, price, address or budget changed after this preview. Call preview_order again.",
      );
    }

    if (state.reasons.length > 0) {
      const accepted =
        preview.challengedAt !== null &&
        extra?.confirmed === true &&
        extra.total === state.total &&
        sameSet(extra.reasons, state.reasons);
      if (!accepted) {
        // Recorded and committed, so that only a later call can carry the additional confirmation.
        await tx
          .update(schema.orderPreviews)
          .set({ challengedAt: preview.challengedAt ?? at })
          .where(eq(schema.orderPreviews.id, preview.id));
        return { challenge: { total: state.total, reasons: state.reasons, budget: state.profile.budget } };
      }
    }

    const prep = Math.max(...state.lines.map((l) => l.dish.prepMinutes));
    const id = newId("ord");
    await tx
      .update(schema.orderPreviews)
      .set({ usedAt: at })
      .where(eq(schema.orderPreviews.id, preview.id));
    await tx.insert(schema.orders).values({
      id,
      userId,
      previewId: preview.id,
      restaurantId: state.restaurant!.id,
      total: state.total,
      address: state.profile.address,
      etaMinutes: state.etaMinutes,
      status: "PLACED",
      schedule: planDelivery(at, prep, state.etaMinutes),
      placedAt: at,
    });
    await tx.insert(schema.orderItems).values(
      state.lines.map(({ dish, quantity }) => ({
        orderId: id,
        dishId: dish.id,
        name: dish.name,
        unitPrice: dish.price,
        quantity,
      })),
    );
    await tx.insert(schema.orderEvents).values({ orderId: id, status: "PLACED", at });
    await clearCart(tx, userId);
    return { order: await describeOrder(tx, userId, id) };
  });

  if (outcome.challenge) {
    const { total, reasons, budget } = outcome.challenge;
    const why = [
      reasons.includes("ABOVE_2000") ? `it is above ₹${HIGH_VALUE_LIMIT}` : "",
      reasons.includes("OVER_BUDGET") ? `it is above the user's budget of ₹${budget}` : "",
    ].filter(Boolean);
    throw new CommerceError(
      "ADDITIONAL_CONFIRMATION_REQUIRED",
      `No order was placed. The total is ₹${total} and ${why.join(" and ")}. Ask the user again, naming the total. ` +
        "Only if they agree, call place_order with the same confirmation_id and additional_confirmation.",
      { additional_confirmation: { confirmed: true, total, reasons } },
    );
  }
  return outcome.order;
}

/** Moves an order to the stage it should have reached by now and records each stage passed. */
async function advance(tx: Tx, userId: string, orderId: string) {
  const [order] = await tx
    .select()
    .from(schema.orders)
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, userId)))
    .for("update");
  if (!order) throw new CommerceError("ORDER_NOT_FOUND", "No order has this id.");
  const due = dueStages(order.status, order.schedule, now());
  if (due.length > 0) {
    await tx
      .insert(schema.orderEvents)
      .values(due.map((s) => ({ orderId, status: s.status, at: new Date(s.at) })))
      .onConflictDoNothing();
    order.status = due.at(-1)!.status;
    await tx.update(schema.orders).set({ status: order.status }).where(eq(schema.orders.id, orderId));
  }
  return order;
}

async function describeOrder(tx: Tx, userId: string, orderId: string) {
  const [order] = await tx
    .select({ order: schema.orders, restaurant: schema.restaurants.name })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.restaurants.id, schema.orders.restaurantId))
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, userId)));
  const { order: o, restaurant } = order!;
  const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
  const events = await tx
    .select()
    .from(schema.orderEvents)
    .where(eq(schema.orderEvents.orderId, orderId))
    .orderBy(asc(schema.orderEvents.at));
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { restaurant_id: o.restaurantId, name: plain(restaurant) },
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: plain(i.name),
      quantity: i.quantity,
      unit_price: i.unitPrice,
      line_total: i.unitPrice * i.quantity,
    })),
    total: o.total,
    delivery_address: o.address,
    eta_minutes: o.etaMinutes,
    placed_at: o.placedAt.toISOString(),
    can_cancel: canCancel(o.status),
    history: events.map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}

export type OrderView = Awaited<ReturnType<typeof describeOrder>>;

/** Without an id, returns the user's latest order. */
export async function trackOrder(userId: string, orderId?: string): Promise<OrderView> {
  return getDb().transaction(async (tx) => {
    const id = orderId ?? (await latestOrderId(tx, userId));
    await advance(tx, userId, id);
    return describeOrder(tx, userId, id);
  });
}

async function latestOrderId(tx: Tx, userId: string): Promise<string> {
  const [row] = await tx
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(eq(schema.orders.userId, userId))
    .orderBy(desc(schema.orders.placedAt))
    .limit(1);
  if (!row) throw new CommerceError("ORDER_NOT_FOUND", "There are no orders yet.");
  return row.id;
}

export async function cancelOrder(userId: string, orderId: string): Promise<OrderView> {
  return getDb().transaction(async (tx) => {
    const order = await advance(tx, userId, orderId);
    if (!canCancel(order.status)) {
      throw new CommerceError(
        "ORDER_NOT_CANCELLABLE",
        `This order is ${order.status} and can no longer be cancelled.`,
        { status: order.status },
      );
    }
    await tx.update(schema.orders).set({ status: "CANCELLED" }).where(eq(schema.orders.id, orderId));
    await tx.insert(schema.orderEvents).values({ orderId, status: "CANCELLED", at: now() });
    return describeOrder(tx, userId, orderId);
  });
}

export async function listOrders(userId: string): Promise<OrderView[]> {
  const rows = await getDb()
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(eq(schema.orders.userId, userId))
    .orderBy(desc(schema.orders.placedAt))
    .limit(20);
  const result: OrderView[] = [];
  for (const { id } of rows) result.push(await trackOrder(userId, id));
  return result;
}
