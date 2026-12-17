import { artists, eventArtists } from "@dpmedia/db/schema";
import type { getMusicDb } from "../db";
import { ensureUniqueSlug, generateSlug } from "./slug";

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

/**
 * Link lineup names to existing artist profiles (case-insensitive, matched in JS so non-ASCII
 * names work). Best-effort: the show is already saved, so failures are logged, not thrown.
 * Returns the linked artist names.
 */
export async function linkLineupArtists(
  db: ReturnType<typeof getMusicDb>,
  eventId: number,
  names: readonly string[],
): Promise<string[]> {
  if (names.length === 0) {
    return [];
  }
  try {
    const wanted = new Set(names.map((name) => name.trim().toLowerCase()));
    const matched = (await db.select({ id: artists.id, name: artists.name }).from(artists)).filter(
      (artist) => wanted.has(artist.name.trim().toLowerCase()),
    );
    if (matched.length > 0) {
      await db
        .insert(eventArtists)
        .values(matched.map((artist) => ({ artistId: artist.id, eventId })))
        .onConflictDoNothing();
    }
    return matched.map((artist) => artist.name);
  } catch (error) {
    console.error("[api] link lineup:", error);
    return [];
  }
}

/**
 * Compare artist names by their letters and digits only, like the admin flyer import, but
 * accent- and script-aware so "Muñoz" matches "Munoz" and non-Latin names still get a key.
 */
export function artistNameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Link a lineup to an event, creating an unclaimed stub profile ("Profile pending update.")
 * for any performer who isn't on the site yet, the same stub the admin flyer import makes.
 * Admin-only: community submissions use `linkLineupArtists`, which never creates artists.
 */
export async function linkOrCreateLineupArtists(
  db: ReturnType<typeof getMusicDb>,
  eventId: number,
  names: readonly string[],
  stub: { genre: (typeof artists.$inferInsert)["genre"]; location: string },
): Promise<{ linked: string[]; created: string[] }> {
  // The show is already saved, so a failure here is logged and the post still succeeds.
  try {
    return await linkOrCreate(db, eventId, names, stub);
  } catch (error) {
    console.error("[api] link or create lineup:", error);
    return { linked: [], created: [] };
  }
}

async function linkOrCreate(
  db: ReturnType<typeof getMusicDb>,
  eventId: number,
  names: readonly string[],
  stub: { genre: (typeof artists.$inferInsert)["genre"]; location: string },
): Promise<{ linked: string[]; created: string[] }> {
  const wanted = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim().replaceAll(/\s+/g, " ").slice(0, 150);
    const key = artistNameKey(name);
    if (key && !wanted.has(key)) wanted.set(key, name);
  }
  if (wanted.size === 0) return { linked: [], created: [] };

  const saved = await db.select({ id: artists.id, name: artists.name }).from(artists);
  const byKey = new Map(saved.map((artist) => [artistNameKey(artist.name), artist]));
  const linked: { id: number; name: string }[] = [];
  const created: string[] = [];
  for (const [key, name] of wanted) {
    const existing = byKey.get(key);
    if (existing) {
      linked.push(existing);
      continue;
    }
    const slug = await ensureUniqueSlug(db, generateSlug(name) || "artist", undefined, "artists");
    const [artist] = await db
      .insert(artists)
      .values({
        bio: "Profile pending update.",
        claimed: false,
        genre: stub.genre,
        location: stub.location,
        name,
        slug,
      })
      .returning({ id: artists.id, name: artists.name });
    if (artist) {
      linked.push(artist);
      created.push(artist.name);
    }
  }
  if (linked.length > 0) {
    await db
      .insert(eventArtists)
      .values(linked.map((artist) => ({ artistId: artist.id, eventId })))
      .onConflictDoNothing();
  }
  return { linked: linked.map((artist) => artist.name), created };
}
