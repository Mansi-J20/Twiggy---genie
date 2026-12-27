"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ToolOutput } from "@/lib/mcp/contracts";
import { api, ApiError, messageOf } from "./api";
import type { Cart } from "./cart-panel";

type Dish = ToolOutput<"get_menu">["dishes"][number];

/** One menu. The server decides what this user may add, the same way it does for Genie. */
export function Menu({ dishes }: { dishes: Dish[] }) {
  const [cart, setCart] = useState<Cart>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** A dish waiting for the user to agree to replace a cart from another restaurant. */
  const [switching, setSwitching] = useState<Dish>();

  useEffect(() => {
    api<Cart>("/api/cart").then(setCart).catch(() => undefined);
  }, []);

  const add = async (dish: Dish, replace_cart = false) => {
    setBusy(true);
    setError("");
    setSwitching(undefined);
    try {
      setCart(await api<Cart>("/api/cart", "POST", { dish_id: dish.dish_id, quantity: 1, replace_cart }));
    } catch (e) {
      if (e instanceof ApiError && e.code === "CART_HAS_OTHER_RESTAURANT") setSwitching(dish);
      else setError(messageOf(e));
    }
    setBusy(false);
  };
  const inCart = (id: string) => cart?.items.find((i) => i.dish_id === id)?.quantity;

  return (
    <>
      <ul className="menu">
        {dishes.map((dish) => (
          <li key={dish.dish_id} className={dish.availability === "allowed" ? undefined : "blocked"}>
            <span className={`mark ${dish.veg_type}`} title={dish.veg_type} />
            <span>
              <strong>{dish.name}</strong>
              <small>
                {dish.reason ??
                  [
                    `Spice ${dish.spice_level} of 5`,
                    `rated ${dish.rating}`,
                    `about ${dish.eta_minutes} min`,
                    dish.labelled_allergens.length > 0
                      ? `contains ${dish.labelled_allergens.join(", ").replaceAll("_", " ")}`
                      : "no allergen information recorded",
                  ].join(", ")}
              </small>
            </span>
            <span className="price">₹{dish.price}</span>
            <button type="button" className="secondary" disabled={busy || !dish.orderable} onClick={() => add(dish)} aria-label={`Add ${dish.name}`}>
              {inCart(dish.dish_id) ? `Add (${inCart(dish.dish_id)})` : "Add"}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      {switching && (
        <div className="notice" role="alert">
          <p>Your cart has dishes from {cart?.restaurant?.name ?? "another restaurant"}. An order comes from one restaurant.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => add(switching, true)}>Empty it and add {switching.name}</button>
            <button type="button" className="secondary" onClick={() => setSwitching(undefined)}>Keep my cart</button>
          </div>
        </div>
      )}
      {cart && cart.items.length > 0 && (
        <div className="cart-bar">
          <span>{cart.restaurant?.name}: ₹{cart.total}</span>
          <Link href="/">Review in chat</Link>
        </div>
      )}
    </>
  );
}
