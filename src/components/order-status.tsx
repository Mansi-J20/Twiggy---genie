"use client";

import { useEffect, useState } from "react";
import type { OrderView } from "@/lib/commerce/orders";

const STAGES = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Preparing"],
  ["OUT_FOR_DELIVERY", "On the way"],
  ["DELIVERED", "Delivered"],
] as const;

/** Follows one order live. The server pushes each new stage. */
export function OrderStatus({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<OrderView>();
  useEffect(() => {
    const events = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/events`);
    events.onmessage = (event) => {
      const next = JSON.parse(event.data) as OrderView;
      setOrder(next);
      if (next.status === "DELIVERED" || next.status === "CANCELLED") events.close();
    };
    return () => events.close();
  }, [orderId]);

  if (!order) return null;
  const reached = STAGES.findIndex(([id]) => id === order.status);
  return (
    <section className="order" aria-live="polite">
      <h3>{order.restaurant.name}<span>₹{order.total}</span></h3>
      {order.status === "CANCELLED" ? (
        <p>This order was cancelled.</p>
      ) : (
        <ol>
          {STAGES.map(([id, label], i) => (
            <li key={id} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>{label}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
