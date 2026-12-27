let testNow: Date | undefined;

/**
 * Current time. Opening hours are always enforced against it.
 *
 * TWIGGY_CLOCK_OFFSET_MINUTES moves the clock so that the eval script can run at any hour on a
 * developer machine. It is ignored on Vercel, so the deployed app always uses real time.
 */
export function now(): Date {
  if (testNow) return new Date(testNow);
  const offset = process.env.VERCEL ? 0 : Number(process.env.TWIGGY_CLOCK_OFFSET_MINUTES ?? 0);
  return new Date(Date.now() + (Number.isFinite(offset) ? offset : 0) * 60_000);
}

/** Unit tests only. */
export function setTestNow(date: Date | undefined): void {
  testNow = date;
}
