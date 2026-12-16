/** Helpers for community show submissions (POST /api/music/events). */

const MAX_LINEUP = 20;

/**
 * Normalise a submitted start time to the 24-hour `HH:mm` the admin editor's
 * `<input type="time">` and the event structured data expect. Accepts `19:00`,
 * `7:00 PM`, `7pm` and `7:30pm`; anything else returns null.
 */
export function normalizeEventTime(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = value
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!match) {
    return null;
  }
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  const meridiem = match[3]?.replaceAll(".", "");
  if (minutes > 59) {
    return null;
  }
  if (meridiem) {
    if (hours < 1 || hours > 12) {
      return null;
    }
    hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
  } else if (hours > 23 || match[2] === undefined) {
    return null;
  }
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Split a comma-separated lineup into unique, trimmed names (case-insensitive). */
export function parseLineup(value: unknown): string[] {
  if (typeof value !== "string") {
    return [];
  }
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of value.split(",")) {
    const name = raw.trim().slice(0, 255);
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
    if (names.length >= MAX_LINEUP) {
      break;
    }
  }
  return names;
}
