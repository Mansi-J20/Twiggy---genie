"use client";

import Link from "next/link";
import { useState } from "react";
import { Dish } from "./icons";

type Restaurant = { restaurant_id: string; name: string; cuisine: string; rating: number; open_hours: string; open_now: boolean };

export function RestaurantList({ restaurants }: { restaurants: Restaurant[] }) {
  const [name, setName] = useState("");
  const [cuisine, setCuisine] = useState("");
  const shown = restaurants.filter(
    (r) => (!cuisine || r.cuisine === cuisine) && r.name.toLowerCase().includes(name.trim().toLowerCase()),
  );
  return (
    <>
      <div className="toolbar">
        <input type="search" value={name} onChange={(e) => setName(e.target.value)} placeholder="Restaurant name" aria-label="Restaurant name" />
        <select value={cuisine} onChange={(e) => setCuisine(e.target.value)} aria-label="Cuisine">
          <option value="">All cuisines</option>
          {[...new Set(restaurants.map((r) => r.cuisine))].sort().map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      {shown.length === 0 && <p className="muted">No restaurant matches.</p>}
      <ul className="places">
        {shown.map((r) => (
          <li key={r.restaurant_id}>
            <Link href={`/restaurants/${r.restaurant_id}`} className={r.open_now ? undefined : "shut"}>
              <Dish cuisine={r.cuisine} size={64} />
              <strong>{r.name}</strong>
              <span>{r.cuisine}, rated {r.rating}</span>
              <small>{r.open_now ? `Open now, ${r.open_hours}` : `Closed now, hours ${r.open_hours}`}</small>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
