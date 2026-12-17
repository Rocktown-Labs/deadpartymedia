import { events, venues } from "@dpmedia/db/schema";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireRole } from "../../auth";
import type { AppEnv } from "../../bindings";
import { getMusicDb } from "../../db";
import { linkLineupArtists, normalizeEventTime } from "../../lib/event-submission";
import { r2Put } from "../../lib/r2";
import { safeHttpUrl, truncateText } from "../../lib/security";
import { ensureUniqueSlug, generateSlug } from "../../lib/slug";
import { generateImagePathname, validateImageFile } from "../../lib/upload";

// Keys are super_admin only: a key stops working if its owner loses super_admin.
const AGENT_ROLES = ["super_admin"] as const;
const EVENT_GENRES = ["COUNTRY", "EDM", "HARDCORE & ROCK", "HIP-HOP & R&B", "OTHER"] as const;

const venueKey = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Match a flyer's venue name to a saved venue: exact (ignoring case and punctuation), or the
 * start of exactly one saved name ("Vino's" -> "Vino's Pizza-Pub-Brewery").
 */
export function matchVenue<T extends { name: string }>(name: string, saved: T[]): T | null {
  const key = venueKey(name);
  if (!key) return null;
  const exact = saved.find((venue) => venueKey(venue.name) === key);
  if (exact) return exact;
  if (key.length < 4) return null;
  const prefixed = saved.filter((venue) => venueKey(venue.name).startsWith(key));
  return prefixed.length === 1 ? (prefixed[0] ?? null) : null;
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
    const validation = validateImageFile(flyer);
    if (!validation.valid) throw new HTTPException(400, { message: validation.error });

    const pathname = `uploads/${caller.userId}/${crypto.randomUUID()}-${generateImagePathname("event", flyer.name)}`;
    const image = await r2Put(c.env, pathname, await flyer.arrayBuffer(), flyer.type);

    const db = getMusicDb(c.env);
    const venue = matchVenue(
      input.venue,
      await db
        .select({
          address: venues.address,
          city: venues.city,
          id: venues.id,
          name: venues.name,
          state: venues.state,
          zip: venues.zip,
        })
        .from(venues),
    );
    // Same format as the admin form's "Select Saved Venue".
    const venueLocation = venue
      ? [venue.address, venue.city, `${venue.state} ${venue.zip || ""}`.trim()]
          .filter(Boolean)
          .join(", ")
      : null;
    const slug = await ensureUniqueSlug(db, generateSlug(input.title), undefined, "events");
    const [created] = await db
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
    if (!created) throw new HTTPException(500, { message: "Failed to save the show" });
    const linked = await linkLineupArtists(db, created.id, input.artists ?? []);
    const origin = c.env.WEB_APP_URL.replace(/\/$/, "");
    return c.json(
      {
        id: created.id,
        status: "draft" as const,
        image,
        linkedArtists: linked,
        linkedVenue: venue?.name ?? null,
        editUrl: `${origin}/admin/events/${created.id}`,
        publicUrl: `${origin}/events/${created.slug}`,
      },
      201,
    );
  },
);
