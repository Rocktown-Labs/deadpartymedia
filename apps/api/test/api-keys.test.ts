import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { eq } from "drizzle-orm";
import { artists, eventArtists, events, venues } from "@dpmedia/db/schema";
import { app } from "../src/index";
import { getMusicDb } from "../src/db";
import { matchVenue, parseVenueLocation } from "../src/routes/music/agent";
import { client, grant, signUp, type TestIdentity } from "./helpers";

// 1x1 PNG
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

function postShow(key: string, event: unknown) {
  const form = new FormData();
  form.set("flyer", new File([PNG], "flyer.png", { type: "image/png" }));
  form.set("event", JSON.stringify(event));
  return app.request(
    "http://localhost:3000/music/agent/events",
    { method: "POST", headers: { "x-api-key": key }, body: form },
    env,
  );
}

describe("API keys for agent posting", () => {
  let admin: TestIdentity, writer: TestIdentity;
  beforeAll(async () => {
    admin = await signUp("keys-admin@example.test");
    writer = await signUp("keys-writer@example.test");
    await grant(admin, "music", "super_admin");
    await grant(writer, "music", "writer");
  });

  it("only lets super_admins create keys", async () => {
    const res = await client(writer.cookie).music.admin["api-keys"].$post({
      json: { name: "Nope" },
    });
    expect(res.status).toBe(403);
  });

  it("keeps Better Auth's public key endpoints switched off", async () => {
    const res = await app.request(
      "http://localhost:3000/api/auth/api-key/create",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: writer.cookie,
          origin: "http://localhost:3001",
        },
        body: JSON.stringify({ name: "sneaky" }),
      },
      env,
    );
    expect(res.status).toBe(404);
  });

  it("creates a key that posts a draft show as its owner, then stops working once revoked", async () => {
    const created = await client(admin.cookie).music.admin["api-keys"].$post({
      json: { name: "Owner's assistant", expiresInDays: 90 },
    });
    expect(created.status).toBe(201);
    const { id, key } = (await created.json()) as { id: string; key: string };
    expect(key.startsWith("dp_")).toBe(true);

    const listed = (await (await client(admin.cookie).music.admin["api-keys"].$get()).json()) as {
      keys: { id: string; name: string; start: string | null; expiresAt: number | null }[];
    };
    const row = listed.keys.find((k) => k.id === id);
    expect(row?.name).toBe("Owner's assistant");
    expect(row?.expiresAt).toBeGreaterThan(Date.now());
    expect(JSON.stringify(listed)).not.toContain(key);

    const [vinos] = await getMusicDb(env)
      .insert(venues)
      .values({
        name: "Vino's Pizza-Pub-Brewery",
        slug: "vinos-agent-test",
        address: "923 W 7th St",
        city: "Little Rock",
        state: "AR",
      })
      .returning({ id: venues.id });
    const posted = await postShow(key, {
      title: "Dead Party Presents: Cover Show",
      date: "2026-12-18",
      time: "7:45 PM",
      venue: "Vino's",
      location: "Little Rock, AR",
      price: "$15",
      artists: ["Crybabie", "Aurora the Band"],
    });
    expect(posted.status).toBe(201);
    const body = (await posted.json()) as { id: number; status: string; editUrl: string };
    expect(body.status).toBe("draft");
    const [saved] = await getMusicDb(env).select().from(events).where(eq(events.id, body.id));
    expect(saved).toMatchObject({ status: "draft", time: "19:45", createdById: admin.userId });
    expect(saved?.image).toContain("/api/media/uploads/");
    // "Vino's" on the flyer links the saved venue and takes its address.
    expect(saved).toMatchObject({
      venueId: vinos?.id,
      venue: "Vino's Pizza-Pub-Brewery",
      location: "923 W 7th St, Little Rock, AR",
    });

    // Performers not on the site get a stub profile linked to the show; known ones are reused.
    expect(body).toMatchObject({
      linkedArtists: ["Crybabie", "Aurora the Band"],
      createdArtists: ["Crybabie", "Aurora the Band"],
    });
    const stub = await getMusicDb(env).select().from(artists).where(eq(artists.name, "Crybabie"));
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({
      bio: "Profile pending update.",
      claimed: false,
      location: "Little Rock, AR",
    });
    const lineup = await getMusicDb(env)
      .select()
      .from(eventArtists)
      .where(eq(eventArtists.eventId, body.id));
    expect(lineup).toHaveLength(2);
    const encore = await postShow(key, {
      title: "Encore",
      date: "2026-12-19",
      venue: "Vino's",
      artists: ["crybabie", "Crybabie!", "New Band"],
    });
    expect(await encore.json()).toMatchObject({
      linkedArtists: ["Crybabie", "New Band"],
      createdArtists: ["New Band"],
    });
    expect(
      await getMusicDb(env).select().from(artists).where(eq(artists.name, "Crybabie")),
    ).toHaveLength(1);

    // The same show twice (title, venue and date, any case) is refused and points at the first.
    const dupe = await postShow(key, {
      title: "dead party presents: cover show",
      date: "2026-12-18",
      venue: "Vino's",
    });
    expect(dupe.status).toBe(409);
    expect(await dupe.json()).toMatchObject({ id: body.id });
    // Same title and day somewhere else is a different show.
    const elsewhere = await postShow(key, {
      title: "Dead Party Presents: Cover Show",
      date: "2026-12-18",
      venue: "Somewhere Else",
    });
    expect(elsewhere.status).toBe(201);
    // Accents match the saved name; names with no Latin letters still get a profile.
    const accents = await postShow(key, {
      title: "Accents",
      date: "2026-12-22",
      venue: "Vino's",
      artists: ["Crybabié", "東京"],
    });
    expect(await accents.json()).toMatchObject({
      linkedArtists: ["Crybabie", "東京"],
      createdArtists: ["東京"],
    });

    // A venue that isn't saved yet is created from the address, then reused.
    const market = {
      date: "2026-12-20",
      venue: "The Atelier School of Art",
      location: "508 Sherwood Ave, Sherwood, AR 72120",
    };
    const first = await postShow(key, { ...market, title: "Holiday Market" });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      createdVenue: true,
      linkedVenue: "The Atelier School of Art",
    });
    const again = await postShow(key, {
      ...market,
      title: "Holiday Market 2",
      venue: "the atelier school of art",
    });
    expect(await again.json()).toMatchObject({
      createdVenue: false,
      linkedVenue: "The Atelier School of Art",
    });
    const atelier = await getMusicDb(env)
      .select()
      .from(venues)
      .where(eq(venues.name, "The Atelier School of Art"));
    expect(atelier).toHaveLength(1);
    expect(atelier[0]).toMatchObject({
      address: "508 Sherwood Ave",
      city: "Sherwood",
      state: "AR",
      zip: "72120",
    });

    // No usable address: the venue name is kept as text and no venue is created.
    const bare = await postShow(key, { title: "Bare", date: "2026-12-21", venue: "Somewhere New" });
    expect(await bare.json()).toMatchObject({ createdVenue: false, linkedVenue: null });

    expect((await postShow(key, { title: "x", date: "18 Dec", venue: "v" })).status).toBe(400);

    // The key only works for posting shows, not as a super_admin login elsewhere,
    // including Better Auth's own routes (list-sessions would leak live session tokens).
    const updateUser = await app.request(
      "http://localhost:3000/api/auth/update-user",
      {
        method: "POST",
        headers: { "x-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ name: "Hijacked" }),
      },
      env,
    );
    expect(updateUser.status).toBe(403);
    for (const path of [
      "/music/admin/api-keys",
      "/music/admin/invitations",
      "/arts/admin/overview",
      "/api/auth/list-sessions",
      "/api/auth/get-session",
      "/sso/start",
    ]) {
      const other = await app.request(
        `http://localhost:3000${path}`,
        { headers: { "x-api-key": key } },
        env,
      );
      expect({ path, status: other.status }).toEqual({ path, status: 403 });
    }

    const revoked = await client(admin.cookie).music.admin["api-keys"][":id"].$delete({
      param: { id },
    });
    expect(revoked.status).toBe(200);
    expect(
      (await postShow(key, { title: "After revoke", date: "2026-12-20", venue: "508 Sherwood" }))
        .status,
    ).toBe(401);
  });

  it("stops a key working once its owner is no longer a super_admin", async () => {
    const owner = await signUp("keys-demoted@example.test");
    await grant(owner, "music", "super_admin");
    const created = await client(owner.cookie).music.admin["api-keys"].$post({
      json: { name: "Demoted" },
    });
    expect(created.status).toBe(201);
    const { key } = (await created.json()) as { key: string };
    await env.AUTH_DB.prepare(
      "UPDATE app_membership SET role = 'writer' WHERE user_id = ? AND app = 'music'",
    )
      .bind(owner.userId)
      .run();
    const res = await postShow(key, { title: "Demoted post", date: "2026-12-20", venue: "Vino's" });
    expect(res.status).toBe(403);
  });

  it("checks the key before the body", async () => {
    const res = await app.request(
      "http://localhost:3000/music/agent/events",
      { method: "POST" },
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects requests with no key or a made-up key", async () => {
    expect((await postShow("", { title: "x", date: "2026-12-20", venue: "v" })).status).toBe(401);
    expect(
      (await postShow("dp_notarealkey", { title: "x", date: "2026-12-20", venue: "v" })).status,
    ).toBe(401);
  });
});

describe("matchVenue", () => {
  const saved = [
    { name: "Vino's Pizza-Pub-Brewery" },
    { name: "Full Moon Records" },
    { name: "The Hall" },
    { name: "The Hall Annex" },
  ];
  it("matches exact names ignoring case and punctuation", () => {
    expect(matchVenue("full moon records", saved)?.name).toBe("Full Moon Records");
    expect(matchVenue("The Hall", saved)?.name).toBe("The Hall");
  });
  it("matches the start of exactly one saved name", () => {
    expect(matchVenue("Vino's", saved)?.name).toBe("Vino's Pizza-Pub-Brewery");
    expect(matchVenue("Full Moon", saved)?.name).toBe("Full Moon Records");
  });
  it("only matches whole leading words", () => {
    const clubs = [{ name: "Clubhouse" }, { name: "Hall's Bar" }];
    expect(matchVenue("Club", clubs)).toBeNull();
    expect(matchVenue("Halls", clubs)?.name).toBe("Hall's Bar");
  });
  it("leaves unknown, ambiguous or too-short names unlinked", () => {
    expect(matchVenue("508 Sherwood Ave", saved)).toBeNull();
    expect(matchVenue("The H", saved)).toBeNull();
    expect(matchVenue("Vin", saved)).toBeNull();
    expect(matchVenue("", saved)).toBeNull();
  });
});

describe("parseVenueLocation", () => {
  it("splits street, city, state and zip", () => {
    expect(parseVenueLocation("508 Sherwood Ave, Sherwood, AR 72120")).toEqual({
      address: "508 Sherwood Ave",
      city: "Sherwood",
      state: "AR",
      zip: "72120",
    });
    expect(parseVenueLocation("Conway, ar")).toEqual({
      address: null,
      city: "Conway",
      state: "AR",
      zip: null,
    });
  });
  it("needs a city and a two-letter state", () => {
    expect(parseVenueLocation(undefined)).toBeNull();
    expect(parseVenueLocation("Little Rock")).toBeNull();
    expect(parseVenueLocation("508 Sherwood Ave, Sherwood, Arkansas")).toBeNull();
  });
});
