import type { OrderStatus } from "@/lib/db/schema";

export type Stage = { status: OrderStatus; at: string };

/** One simulated minute takes this many real seconds, so a 30-minute delivery takes 6 minutes. */
export function secondsPerMinute(): number {
  const value = Number(process.env.ORDER_SIM_SECONDS_PER_MINUTE ?? 12);
  return Number.isFinite(value) && value > 0 ? value : 12;
}

/** Plans the whole delivery when the order is placed. It ends exactly at the quoted ETA. */
export function planDelivery(placedAt: Date, prepMinutes: number, etaMinutes: number): Stage[] {
  const at = (minutes: number) => new Date(placedAt.getTime() + minutes * secondsPerMinute() * 1000).toISOString();
  return [
    { status: "ACCEPTED", at: at(prepMinutes * 0.15) },
    { status: "PREPARING", at: at(prepMinutes * 0.4) },
    { status: "OUT_FOR_DELIVERY", at: at(prepMinutes) },
    { status: "DELIVERED", at: at(etaMinutes) },
  ];
}

const ORDER: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

/** Stages that are due but not recorded yet, always in order and never skipping one. */
export function dueStages(current: OrderStatus, schedule: Stage[], at: Date): Stage[] {
  const position = ORDER.indexOf(current);
  if (position < 0) return []; // CANCELLED is final
  return schedule.filter((s) => ORDER.indexOf(s.status) > position && new Date(s.at) <= at);
}

export const canCancel = (status: OrderStatus) => status === "PLACED" || status === "ACCEPTED";
