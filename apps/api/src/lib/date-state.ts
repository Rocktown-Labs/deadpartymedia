/**
 * Ported from apps/web/src/lib/events/date-state.ts.
 */

function padDatePart(value: number) {
  return String(value).padStart(2, "0");
}

export function getLocalDateKey(date = new Date()) {
  return `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`;
}

export function isActiveEventDate(eventDate: string, now = new Date()) {
  return eventDate >= getLocalDateKey(now);
}

export function isPastEventDateKey(eventDate: string, now = new Date()) {
  return eventDate < getLocalDateKey(now);
}

/**
 * Parse an event's date-only key ("YYYY-MM-DD") as local midnight. `new Date("2026-08-06")`
 * is UTC midnight, which renders as the previous day anywhere west of UTC.
 */
export function parseEventDate(eventDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate);
  if (!match) {
    return new Date(eventDate);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}
