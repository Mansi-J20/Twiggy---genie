export const TIME_ZONE = "Asia/Kolkata";

const indiaClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function indiaMinutes(at: Date): number {
  const [hour, minute] = indiaClock.format(at).split(":").map(Number);
  return hour! * 60 + minute!;
}

/**
 * Opening time is included and closing time is not: "10:00-23:00" is open from 10:00:00 to
 * 22:59:59. A closing time at or before the opening time means the next day, so "18:00-02:00"
 * is open from 18:00:00 to 01:59:59. Unreadable hours count as closed.
 */
export function isWithinHours(openHours: string, at: Date): boolean {
  const match = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(openHours.trim());
  if (!match) return false;
  const [, openHour, openMinute, closeHour, closeMinute] = match.map(Number);
  const open = openHour! * 60 + openMinute!;
  const close = closeHour! * 60 + closeMinute!;
  const current = indiaMinutes(at);
  return open < close ? current >= open && current < close : current >= open || current < close;
}
