"use client";

import { useState, type FormEvent } from "react";
import { TRACKED_ALLERGENS } from "@/lib/commerce/allergens";
import { api, messageOf } from "./api";

const DIETS = [
  ["veg", "Vegetarian", "No egg, no meat"],
  ["eggetarian", "Eggetarian", "Vegetarian plus egg"],
  ["jain", "Jain", "Only dishes marked Jain-friendly"],
  ["nonveg", "Non-vegetarian", "Everything"],
] as const;
const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const LABELS: Record<string, string> = { tree_nut: "Tree nuts", peanut: "Peanut", egg: "Egg" };
const labelOf = (id: string) => LABELS[id] ?? id[0]!.toUpperCase() + id.slice(1);
const tracked: readonly string[] = TRACKED_ALLERGENS;

type Saved = { diet: string; allergens: string[]; city: string; address: string; budget: number };

export function ProfileForm({ profile }: { profile: Saved | null }) {
  const [status, setStatus] = useState<{ error?: string; saved?: boolean; busy?: boolean }>({});
  const [other, setOther] = useState(profile?.allergens.filter((a) => !tracked.includes(a)).join(", ") ?? "");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const allergens = [...form.getAll("allergen").map(String), ...other.split(",").map((a) => a.trim()).filter(Boolean)];
    setStatus({ busy: true });
    try {
      await api("/api/profile", "PUT", {
        diet: form.get("diet"),
        city: form.get("city"),
        address: form.get("address"),
        budget: Number(form.get("budget")),
        allergens,
      });
      if (!profile) window.location.assign("/");
      else setStatus({ saved: true });
    } catch (e) {
      setStatus({ error: messageOf(e) });
    }
  };

  return (
    <form className="profile" onSubmit={submit} onChange={() => status.saved && setStatus({})}>
      <fieldset>
        <legend>Diet</legend>
        <div className="choices">
          {DIETS.map(([value, label, hint]) => (
            <label key={value} className="choice">
              <input type="radio" name="diet" value={value} defaultChecked={(profile?.diet ?? "veg") === value} />
              <span>{label}<small>{hint}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="choices compact">
          {TRACKED_ALLERGENS.map((id) => (
            <label key={id} className="choice">
              <input type="checkbox" name="allergen" value={id} defaultChecked={profile?.allergens.includes(id)} />
              <span>{labelOf(id)}</span>
            </label>
          ))}
        </div>
        <label>
          Other allergies, separated by commas
          <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} />
        </label>
        {other.trim() && (
          <p className="notice">
            Restaurants on Twiggy only record the seven allergies above. With any other allergy we cannot verify a single
            dish, so ordering is blocked while it is listed here.
          </p>
        )}
        <small>With an allergy, dishes that have no allergen information are blocked too.</small>
      </fieldset>
      <div className="two">
        <label>
          City
          <select name="city" defaultValue={profile?.city ?? "Bengaluru"}>
            {CITIES.map((city) => <option key={city}>{city}</option>)}
          </select>
        </label>
        <label>
          Usual budget per order, in ₹
          <input name="budget" type="number" min={1} max={1000000} step={1} required defaultValue={profile?.budget ?? 500} />
        </label>
      </div>
      <label>
        Delivery address
        <textarea name="address" rows={2} minLength={5} maxLength={300} required defaultValue={profile?.address} />
      </label>
      {status.error && <p className="error" role="alert">{status.error}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={status.busy}>{profile ? "Save changes" : "Start ordering"}</button>
        {status.saved && <span role="status">Saved</span>}
      </div>
    </form>
  );
}
