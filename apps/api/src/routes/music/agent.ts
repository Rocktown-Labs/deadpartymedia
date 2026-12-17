import { events, venues } from "@dpmedia/db/schema";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { requireRole } from "../../auth";
import type { AppEnv } from "../../bindings";
import { getMusicDb } from "../../db";
import { linkOrCreateLineupArtists, normalizeEventTime } from "../../lib/event-submission";
import { r2Put } from "../../lib/r2";
import { safeHttpUrl, truncateText } from "../../lib/security";
import { ensureUniqueSlug, generateSlug } from "../../lib/slug";
import { generateImagePathname, validateImageFile } from "../../lib/upload";

// Keys are super_admin only: a key stops working if its owner loses super_admin.
const AGENT_ROLES = ["super_admin"] as const;
const EVENT_GENRES = ["COUNTRY", "EDM", "HARDCORE & ROCK", "HIP-HOP & R&B", "OTHER"] as const;

const VENUE_COLUMNS = {
  address: venues.address,
  city: venues.city,
  id: venues.id,
  name: venues.name,
  state: venues.state,
  zip: venues.zip,
};

const venueKey = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** Lowercase words with apostrophes dropped and other punctuation as spaces: "vinos pizza pub brewery". */
const venueWords = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Match a flyer's venue name to a saved venue: exact (ignoring case and punctuation), or the
 * leading whole words of exactly one saved name ("Vino's" -> "Vino's Pizza-Pub-Brewery", but
 * "Club" never matches "Clubhouse").
 */
export function matchVenue<T extends { name: string }>(name: string, saved: T[]): T | null {
  const key = venueKey(name);
  if (!key) return null;
  const exact = saved.find((venue) => venueKey(venue.name) === key);
  if (exact) return exact;
  const words = venueWords(name);
  if (key.length < 4) return null;
  const prefixed = saved.filter((venue) => venueWords(venue.name).startsWith(`${words} `));
  return prefixed.length === 1 ? (prefixed[0] ?? null) : null;
}

/**
 * Split "508 Sherwood Ave, Sherwood, AR 72120" into venue address parts. Needs at least a city
 * and a two-letter state; anything before the city is the street address.
 */
export function parseVenueLocation(location: string | undefined) {
  const parts = (location ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const stateZip = /^([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/.exec(parts.at(-1) ?? "");
  const city = parts.at(-2);
  if (!stateZip?.[1] || !city) return null;
  return {
    address: parts.slice(0, -2).join(", ") || null,
    city,
    state: stateZip[1].toUpperCase(),
    zip: stateZip[2] ?? null,
  };
}

/** What an agent read off a flyer. See docs/agents/post-a-show.md. */
export const agentEventSchema = z.object({
  title: z.string().trim().min(1).max(255),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  time: z.string().trim().max(20).optional(),
  venue: z.string().trim().min(1).max(255),
  location: z.string().trim().max(255).optional(),
  description: z.string().trim().max(2000).optional(),
  price: z.string().trim().max(50).optional(),
  ticketLink: z.string().trim().max(2048).optional(),
  genre: z.enum(EVENT_GENRES).optional(),
  artists: z.array(z.string().trim().min(1).max(255)).max(20).optional(),
});

/**
 * Agents (authenticated with an API key, acting as its owner) post a show from a flyer:
 * multipart `flyer` (image) + `event` (JSON, agentEventSchema). Saved as a draft for an admin
 * to check and publish.
 */
export const musicAgentRoutes = new Hono<AppEnv>().post(
  "/agent/events",
  // Check the key/role before reading the body, so a bad key is a 401/403, not a 400.
  async (c, next) => {
    requireRole(c, AGENT_ROLES);
    await next();
  },
  bodyLimit({
    maxSize: 12 * 1024 * 1024 + 65536,
    onError: (c) => c.json({ error: "Flyer must be smaller than 12 MB" }, 413),
  }),
  zValidator("form", z.object({ flyer: z.instanceof(File), event: z.string().min(2).max(20_000) })),
  async (c) => {
    const caller = requireRole(c, AGENT_ROLES);
    const { flyer, event: rawEvent } = c.req.valid("form");
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawEvent);
    } catch {
      throw new HTTPException(400, { message: "event must be JSON" });
    }
    const parsed = agentEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json({ error: "Invalid event", issues: parsed.error.issues }, 400);
    }
    const input = parsed.data;
    const ticketLink = input.ticketLink ? safeHttpUrl(input.ticketLink) : null;
    if (input.ticketLink && !ticketLink) {
      throw new HTTPException(400, { message: "ticketLink must be an http(s) URL" });
    }
    const time = input.time ? normalizeEventTime(input.time) : null;
    if (input.time && !time) {
      throw new HTTPException(400, { message: "time must look like 19:30 or 7:30 PM" });
    }
    const db = getMusicDb(c.env);
    let venue = matchVenue(input.venue, await db.select(VENUE_COLUMNS).from(venues));
    // Same rule as the admin flyer import: one show per title, venue and day. The venue counts
    // as the same when the name matches as written or the show is linked to the matched venue.
    const sameVenue = sql`lower(${events.venue}) = ${input.venue.toLowerCase()}`;
    const [duplicate] = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.date, input.date),
          sql`lower(${events.title}) = ${input.title.toLowerCase()}`,
          venue ? or(sameVenue, eq(events.venueId, venue.id)) : sameVenue,
        ),
      )
      .limit(1);
    if (duplicate) {
      const origin = c.env.WEB_APP_URL.replace(/\/$/, "");
      return c.json(
        {
          error: "This show is already on the site",
          id: duplicate.id,
          editUrl: `${origin}/admin/events/${duplicate.id}`,
        },
        409,
      );
    }
    const validation = validateImageFile(flyer);
    if (!validation.valid) throw new HTTPException(400, { message: validation.error });

    const pathname = `uploads/${caller.userId}/${crypto.randomUUID()}-${generateImagePathname("event", flyer.name)}`;
    const image = await r2Put(c.env, pathname, await flyer.arrayBuffer(), flyer.type);

    // A venue that isn't saved yet is created from the flyer's address, so the show links to it.
    let createdVenue = false;
    const newVenue = venue ? null : parseVenueLocation(input.location);
    if (newVenue) {
      const venueSlug = await ensureUniqueSlug(
        db,
        generateSlug(input.venue) || "venue",
        undefined,
        "venues",
      );
      const [inserted] = await db
        .insert(venues)
        .values({ ...newVenue, name: input.venue, slug: venueSlug })
        .returning(VENUE_COLUMNS);
      venue = inserted ?? null;
      createdVenue = Boolean(inserted);
    }
    // Same format as the admin form's "Select Saved Venue".
    const venueLocation = venue
      ? [venue.address, venue.city, `${venue.state} ${venue.zip || ""}`.trim()]
          .filter(Boolean)
          .join(", ")
      : null;
    // If the show can't be saved, don't leave a venue we just created behind.
    const dropCreatedVenue = async () => {
      if (createdVenue && venue) await db.delete(venues).where(eq(venues.id, venue.id));
    };
    let created: { id: number; slug: string } | undefined;
    try {
      const slug = await ensureUniqueSlug(db, generateSlug(input.title), undefined, "events");
      [created] = await db
        .insert(events)
        .values({
          createdById: caller.userId,
          date: input.date,
          description: truncateText(
            input.description || `Live show at ${venue?.name ?? input.venue}`,
            2000,
          ),
          genre: input.genre ?? "OTHER",
          image,
          location: venueLocation || input.location || "Little Rock, AR",
          price: input.price || null,
          slug,
          status: "draft",
          ticketLink,
          time: time ?? "19:00",
          title: input.title,
          venue: venue?.name ?? input.venue,
          venueId: venue?.id ?? null,
        })
        .returning({ id: events.id, slug: events.slug });
    } catch (error) {
      await dropCreatedVenue();
      throw error;
    }
    if (!created) {
      await dropCreatedVenue();
      throw new HTTPException(500, { message: "Failed to save the show" });
    }
    // Performers who aren't on the site yet get a stub profile, like the admin flyer import.
    const lineup = await linkOrCreateLineupArtists(db, created.id, input.artists ?? [], {
      genre: input.genre ?? "OTHER",
      location: venue ? `${venue.city}, ${venue.state}` : "Arkansas",
    });
    const origin = c.env.WEB_APP_URL.replace(/\/$/, "");
    return c.json(
      {
        id: created.id,
        status: "draft" as const,
        image,
        linkedArtists: lineup.linked,
        createdArtists: lineup.created,
        linkedVenue: venue?.name ?? null,
        createdVenue,
        editUrl: `${origin}/admin/events/${created.id}`,
        publicUrl: `${origin}/events/${created.slug}`,
      },
      201,
    );
  },
);
