"use client";

import { useState } from "react";
import type { ToolOutput } from "@/lib/mcp/contracts";
import { api, messageOf } from "./api";
import { Dish } from "./icons";

export type Cart = ToolOutput<"view_cart">;

type Props = { cart?: Cart; busy: boolean; onChange: (cart: Cart) => void; onCheckout: () => void };

export function CartPanel({ cart, busy, onChange, onCheckout }: Props) {
  const [error, setError] = useState("");
  const setQuantity = async (dish_id: string, quantity: number) => {
    setError("");
    try {
      onChange(await api<Cart>("/api/cart", "POST", { dish_id, quantity, mode: "set" }));
    } catch (e) {
      setError(messageOf(e));
    }
  };

  return (
    <aside className="cart" aria-label="Cart">
      <h2>Your cart</h2>
      {!cart || cart.items.length === 0 ? (
        <div className="cart-empty">
          <Dish cuisine="Street Food" size={120} />
          <p className="muted">Nothing here yet. Tell Genie what you feel like.</p>
        </div>
      ) : (
        <>
          <p className="cart-from">{cart.restaurant?.name}</p>
          <ul>
            {cart.items.map((item) => (
              <li key={item.dish_id}>
                <span className={`mark ${item.veg_type}`} title={item.veg_type} />
                <span className="cart-name">{item.name}<small>₹{item.unit_price} each</small>{item.labelled_allergens.length === 0 && <small>No allergen information recorded</small>}</span>
                <span className="stepper">
                  <button type="button" disabled={busy} onClick={() => setQuantity(item.dish_id, item.quantity - 1)} aria-label={`One less ${item.name}`}>−</button>
                  <span>{item.quantity}</span>
                  <button type="button" disabled={busy} onClick={() => setQuantity(item.dish_id, item.quantity + 1)} aria-label={`One more ${item.name}`}>+</button>
                </span>
                <span className="cart-price">₹{item.line_total}</span>
              </li>
            ))}
          </ul>
          <dl>
            <div><dt>Total</dt><dd>₹{cart.total}</dd></div>
            <div><dt>Arrives in about</dt><dd>{cart.eta_minutes} min</dd></div>
          </dl>
          {cart.total > cart.budget && <p className="notice">₹{cart.total - cart.budget} over your ₹{cart.budget} budget. Genie will ask twice.</p>}
          {cart.problems.map((p, i) => <p key={i} className="error">{p.message}</p>)}
          <button type="button" className="primary" disabled={busy || cart.problems.length > 0} onClick={onCheckout}>Review order</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  );
}
