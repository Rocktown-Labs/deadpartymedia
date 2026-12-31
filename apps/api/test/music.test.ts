import { env, introspectWorkflowInstance } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { app, scheduled } from "../src/index";
import {
  claimBackfillLock,
  refreshBackfillLock,
  releaseBackfillLock,
} from "../src/jobs/backfill-coordinator";
import { renderOgHtml } from "../src/routes/music/og";
import { eq } from "drizzle-orm";
import { getMusicDb } from "../src/db";
import {
  artists,
  posts,
  users,
  articleComments,
  postArtists,
  backfillRuns,
  postImportSources,
} from "@dpmedia/db/schema";
import { client, grant, signUp, type TestIdentity } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("music native D1 API", () => {
  let admin: TestIdentity, writer: TestIdentity, fan: TestIdentity, artsAdmin: TestIdentity;
  beforeAll(async () => {
    admin = await signUp("music-admin@example.test");
    writer = await signUp("writer@example.test");
    fan = await signUp("fan@example.test");
    artsAdmin = await signUp("arts-admin@example.test");
    await grant(admin, "music", "super_admin");
    await grant(writer, "music", "writer");
    await grant(artsAdmin, "arts", "super_admin");
    const db = getMusicDb(env);
    await db.insert(users).values(
      [admin, writer, fan].map((identity) => ({
        clerkId: identity.userId,
        email: identity.email,
        firstName: "Test",
        role:
          identity === fan
            ? ("fan" as const)
            : identity === writer
              ? ("writer" as const)
              : ("super_admin" as const),
        onboardingComplete: true,
      })),
    );
    await db.insert(posts).values([
      {
        id: 101,
        title: "Published",
        slug: "published",
        category: "OTHER",
        excerpt: "Test",
        content:
          '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Stored content"}]}]}',
        authorId: writer.userId,
        status: "published",
        vertical: "music",
      },
      {
        id: 102,
        title: "Private draft",
        slug: "private-draft",
        category: "OTHER",
        excerpt: "Test",
        content: "Draft",
        authorId: writer.userId,
        status: "draft",
        vertical: "music",
      },
      {
        id: 103,
        title: "Other writer",
        slug: "other-writer",
        category: "OTHER",
        excerpt: "Test",
        content: "Other",
        authorId: admin.userId,
        status: "published",
        vertical: "music",
      },
    ]);
  });
  it("lists published posts and renders stored TipTap content", async () => {
    const response = await client().music.posts.$get({ query: { limit: "100" } });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect("results" in data && data.results.map((row) => row.slug)).toEqual([
      "published",
      "other-writer",
    ]);
    const detail = await client().music.posts[":slug"].$get({
      param: { slug: "published" },
      query: {},
    });
    const article = await detail.json();
    expect("content" in article && article.content).toContain("<p>Stored content</p>");
  });
  it("does not expose drafts through public slug lookups", async () => {
    expect(
      (await client().music.posts[":slug"].$get({ param: { slug: "private-draft" }, query: {} }))
        .status,
    ).toBe(404);
  });
  it("rejects arts-only administrators at music mutation and desk boundaries", async () => {
    expect(
      (
        await client(artsAdmin.cookie).music.actions.admin.posts.deletePost.$post({
          json: { id: 101 },
        })
      ).status,
    ).toBe(403);
    expect(
      (await client(artsAdmin.cookie).music.pages.admin.posts.$get({ query: {} })).status,
    ).toBe(403);
  });
  it("projects native identity updates without changing app membership", async () => {
    const identity = await signUp("profile-update@example.test");
    await getMusicDb(env)
      .insert(users)
      .values({ clerkId: identity.userId, email: identity.email, firstName: "Test", role: "fan" });
    const response = await app.request(
      "http://localhost:3000/api/auth/update-user",
      {
        method: "POST",
        headers: {
          cookie: identity.cookie,
          origin: "http://localhost:3001",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "Updated Fan" }),
      },
      env,
    );
    expect(response.status).toBe(200);
    const [row] = await getMusicDb(env)
      .select()
      .from(users)
      .where(eq(users.clerkId, identity.userId));
    expect([row?.firstName, row?.lastName]).toEqual(["Updated", "Fan"]);
    expect(row?.role).toBe("fan");
    expect((await client(identity.cookie).music.pages.admin.posts.$get({ query: {} })).status).toBe(
      403,
    );
  });
  it("loads static editor routes before parameter routes", async () => {
    const paths = [
      "posts/new",
      "posts/wordpress",
      "artists/new",
      "artists/import",
      "events/new",
      "events/import",
      "music/new",
      "music/submissions",
      "venues/new",
    ];
    for (const path of paths) {
      const response = await app.request(
        `http://localhost:3000/music/pages/admin/${path}`,
        { headers: { cookie: admin.cookie } },
        env,
      );
      expect({ path, status: response.status }).toEqual({ path, status: 200 });
    }
  });
  it("publishes drafts with native millisecond timestamps", async () => {
    const response = await client(
      writer.cookie,
    ).music.actions.admin.posts.bulkUpdatePostStatus.$post({
      json: { formData: { postIds: "102", status: "published" } },
    });
    expect(response.status).toBe(200);
    const [row] = await getMusicDb(env).select().from(posts).where(eq(posts.id, 102));
    expect(row?.status).toBe("published");
    expect(row?.publishedAt?.getTime()).toBeGreaterThan(1700000000000);
    await getMusicDb(env)
      .update(posts)
      .set({ status: "draft", publishedAt: null })
      .where(eq(posts.id, 102));
  });
  it("rejects anonymous editorial writes", async () => {
    expect(
      (await client().music.actions.admin.posts.deletePost.$post({ json: { id: 101 } })).status,
    ).toBe(401);
  });
  it("preserves writer ownership checks", async () => {
    const result = await client(writer.cookie).music.actions.admin.posts.updatePost.$post({
      json: { id: 103, formData: { title: "Attempted overwrite" } },
    });
    expect(result.status).toBe(403);
    const [row] = await getMusicDb(env).select().from(posts).where(eq(posts.id, 103));
    expect(row?.title).toBe("Other writer");
  });
  it("allows validated native editorial creation", async () => {
    const response = await client(writer.cookie).music.actions.admin.posts.createPost.$post({
      json: {
        formData: {
          title: "Created through RPC",
          slug: "rpc-created",
          category: "OTHER",
          excerpt: "A complete article",
          content: "<p>Native API</p>",
          status: "published",
          isCoverStory: "false",
          artistIds: "[]",
        },
      },
    });
    expect(response.status).toBe(200);
    const [row] = await getMusicDb(env).select().from(posts).where(eq(posts.slug, "rpc-created"));
    expect(row?.authorId).toBe(writer.userId);
  });
  it("keeps deletion approval scoped to music administrators", async () => {
    const [post] = await getMusicDb(env)
      .insert(posts)
      .values({
        title: "Deletion review",
        slug: "deletion-review",
        category: "OTHER",
        excerpt: "Review",
        content: "<p>Review</p>",
        authorId: writer.userId,
        status: "published",
        vertical: "music",
      })
      .returning();
    expect(post).toBeDefined();
    expect(
      (
        await client(writer.cookie).music.actions.admin.posts.requestDeletePost.$post({
          json: { id: post!.id },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await client(artsAdmin.cookie).music.actions.admin.posts.approveDeletePost.$post({
          json: { id: post!.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await client(admin.cookie).music.actions.admin.posts.approveDeletePost.$post({
          json: { id: post!.id },
        })
      ).status,
    ).toBe(200);
    expect(await getMusicDb(env).select().from(posts).where(eq(posts.id, post!.id))).toHaveLength(
      0,
    );
  });
  it("uses per-user article reads and saves without duplicate rows", async () => {
    for (let i = 0; i < 2; i++) {
      expect(
        (await client(fan.cookie).music.user.articles.read.$post({ json: { article_id: 101 } }))
          .status,
      ).toBe(200);
      expect(
        (await client(fan.cookie).music.user.articles.saved.$post({ json: { article_id: 101 } }))
          .status,
      ).toBeLessThan(300);
    }
    const stats = await client(fan.cookie).music.user.stats.$get({ query: {} });
    const body = await stats.json();
    expect(body).toMatchObject({
      articles_read_count: 1,
      articles_saved_count: 1,
      comments_count: 0,
    });
  });
  it("validates comments and requires completed onboarding", async () => {
    const anonymous = await client().music.articles[":slug"].comments.$post({
      param: { slug: "published" },
      json: { content: "Hello" },
    });
    expect(anonymous.status).toBe(401);
    const response = await client(fan.cookie).music.articles[":slug"].comments.$post({
      param: { slug: "published" },
      json: { content: "Thoughtful comment" },
    });
    expect(response.status).toBe(201);
    const [comment] = await getMusicDb(env)
      .select()
      .from(articleComments)
      .where(eq(articleComments.clerkUserId, fan.userId));
    expect(comment?.userName).toBe("Test User");
  });
  it("uploads to native R2 and serves identical public bytes", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const response = await client(writer.cookie).music.upload.$post({
      query: { type: "content" },
      form: { file: new File([bytes], "test.png", { type: "image/png" }) },
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    if (!("pathname" in body)) throw new Error("Upload failed");
    expect(body.pathname).toContain(writer.userId);
    const object = await env.MUSIC_MEDIA.get(body.pathname);
    expect(new Uint8Array(await object!.arrayBuffer())).toEqual(bytes);
    const publicResponse = await app.request(
      `http://localhost:3000/music/media/${body.pathname}`,
      {},
      env,
    );
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await publicResponse.arrayBuffer())).toEqual(bytes);
  });
  it("rejects HTML disguised as an image and blocks fan uploads", async () => {
    const html = new File(["<script>bad()</script>"], "bad.html", { type: "text/html" });
    expect(
      (
        await client(writer.cookie).music.upload.$post({
          query: { type: "content" },
          form: { file: html },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await client(fan.cookie).music.upload.$post({
          query: { type: "content" },
          form: { file: new File(["x"], "x.png", { type: "image/png" }) },
        })
      ).status,
    ).toBe(403);
  });
  it("allows venue onboarding photo uploads and artist audio uploads", async () => {
    const newVenueUser = await signUp("new-venue@example.test");
    const venuePhoto = await client(newVenueUser.cookie).music.upload.$post({
      query: { type: "venue" },
      form: { file: new File(["venue-img"], "venue.jpg", { type: "image/jpeg" }) },
    });
    expect(venuePhoto.status).toBe(200);

    const audioBytes = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0]);
    const audioUpload = await client(writer.cookie).music.upload.$post({
      query: { type: "audio" },
      form: { file: new File([audioBytes], "demo.mp3", { type: "audio/mpeg" }) },
    });
    expect(audioUpload.status).toBe(200);
    const body = await audioUpload.json();
    if (!("pathname" in body)) throw new Error("Audio upload failed");
    const served = await app.request(`http://localhost:3000/music/media/${body.pathname}`, {}, env);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(audioBytes);
  });
  it("renders flex-safe OG markup without printing false for empty venues", () => {
    const html = renderOgHtml(env, {
      date: "11/23/2026",
      description: "Live show in Little Rock",
      image: "",
      title: "House Show & Benefit",
      type: "event",
      venue: "",
    });
    const divs = html.match(/<div\s+style="[^"]*"/g) ?? [];
    expect(divs.length).toBeGreaterThan(0);
    for (const div of divs) {
      expect(div).toContain("display:flex");
    }
    expect(html).not.toContain("false");
  });
  it("uses public API origins in pagination URLs instead of the internal worker host", async () => {
    const response = await app.request(
      "https://deadparty-api/music/articles/published/comments?page=1&page_size=1",
      { headers: { "x-deadparty-origin": "https://www.deadpartymedia.com" } },
      env,
    );
    expect(response.status).toBe(200);
    await client(fan.cookie).music.articles[":slug"].comments.$post({
      param: { slug: "published" },
      json: { content: "Second comment for pagination" },
    });
    const paged = await app.request(
      "https://deadparty-api/music/articles/published/comments?page=1&page_size=1",
      { headers: { "x-deadparty-origin": "https://www.deadpartymedia.com" } },
      env,
    );
    const payload = (await paged.json()) as { next: string | null };
    expect(payload.next).toBe(
      "https://www.deadpartymedia.com/api/articles/published/comments?page=2&page_size=1",
    );
    const direct = await app.request(
      "https://api.deadpartymedia.com/music/articles/published/comments?page=1&page_size=1",
      {},
      env,
    );
    const directPayload = (await direct.json()) as { next: string | null };
    expect(directPayload.next).toBe(
      "https://api.deadpartymedia.com/music/articles/published/comments?page=2&page_size=1",
    );
  });
  it("merges artists atomically and deduplicates shared relations", async () => {
    const db = getMusicDb(env);
    await db.insert(artists).values([
      {
        id: 201,
        name: "Source",
        slug: "source",
        genre: "OTHER",
        location: "AR",
        bio: "Source bio",
      },
      {
        id: 202,
        name: "Target",
        slug: "target",
        genre: "OTHER",
        location: "AR",
        bio: "Target bio",
      },
    ]);
    await db.insert(postArtists).values([
      { artistId: 201, postId: 101 },
      { artistId: 202, postId: 101 },
    ]);
    const response = await client(
      admin.cookie,
    ).music.actions.admin.artists.mergeArtistRecords.$post({
      json: { sourceArtistId: 201, formData: { targetArtistId: "202" } },
    });
    expect(response.status).toBe(200);
    expect(await db.select().from(artists).where(eq(artists.id, 201))).toEqual([]);
    expect(
      (await db.select().from(postArtists).where(eq(postArtists.postId, 101))).map(
        (row) => row.artistId,
      ),
    ).toEqual([202]);
  });
  it("keeps manual backfill super_admin-only and denies API-key auth", async () => {
    const request = (cookie = "", extra: Record<string, string> = {}) =>
      app.request(
        "http://localhost:3000/music/workflow/backfill",
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3001",
            "content-type": "application/json",
            ...(cookie ? { cookie } : {}),
            ...extra,
          },
          body: JSON.stringify({
            authorId: admin.userId,
            limit: 1,
            offset: 9999,
            source: "local_drafts",
            status: "draft",
          }),
        },
        env,
      );
    expect((await request()).status).toBe(401);
    expect((await request(writer.cookie)).status).toBe(403);
    expect((await request(fan.cookie)).status).toBe(403);
    expect((await request("", { "x-api-key": "not-a-session" })).status).toBe(403);

    const accepted = await request(admin.cookie);
    expect(accepted.status).toBe(200);
    const response = (await accepted.json()) as { runId: string };
    await using workflow = await introspectWorkflowInstance(env.BACKFILL, response.runId);
    await workflow.waitForStatus("complete");
  });

  it("atomically rejects overlapping backfill claims", async () => {
    const firstRunId = crypto.randomUUID();
    const secondRunId = crypto.randomUUID();
    const claims = await Promise.all([
      claimBackfillLock(env.MUSIC_DB, firstRunId),
      claimBackfillLock(env.MUSIC_DB, secondRunId),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const owner = claims[0] ? firstRunId : secondRunId;
    expect(await refreshBackfillLock(env.MUSIC_DB, owner)).toBe(true);
    await releaseBackfillLock(env.MUSIC_DB, owner);
    expect(await refreshBackfillLock(env.MUSIC_DB, owner)).toBe(false);
  });

  it("does not let an active dedupe run block a backfill claim", async () => {
    const db = getMusicDb(env);
    const dedupeRunId = crypto.randomUUID();
    await db.insert(backfillRuns).values({
      runId: dedupeRunId,
      runSource: "dedupe",
      status: "running",
      totalPosts: 0,
      processedPosts: 0,
      results: [],
    });
    const backfillRunId = crypto.randomUUID();
    expect(await claimBackfillLock(env.MUSIC_DB, backfillRunId)).toBe(true);
    await releaseBackfillLock(env.MUSIC_DB, backfillRunId);
  });

  it("starts the scheduled WordPress poll through the existing backfill workflow", async () => {
    const db = getMusicDb(env);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ posts: [] }));
    const startedAt = new Date();
    const scheduledTasks: Promise<unknown>[] = [];
    scheduled({} as ScheduledController, env, {
      waitUntil(task: Promise<unknown>) {
        scheduledTasks.push(task);
      },
    } as unknown as ExecutionContext);
    await Promise.all(scheduledTasks);
    const rows = await db
      .select()
      .from(backfillRuns)
      .where(eq(backfillRuns.runSource, "scheduled"));
    const scheduledRun = rows.find((run) => run.createdAt >= startedAt);
    expect(scheduledRun).toBeDefined();
    if (!scheduledRun) return;
    await using workflow = await introspectWorkflowInstance(env.BACKFILL, scheduledRun.runId);
    await workflow.waitForStatus("complete");
    const [completedRun] = await db
      .select()
      .from(backfillRuns)
      .where(eq(backfillRuns.runId, scheduledRun.runId));
    expect(completedRun).toMatchObject({
      status: "completed",
      runSource: "scheduled",
      totalPosts: 0,
    });
  }, 30_000);

  it("skips a scheduled poll while a backfill owns the sync lease", async () => {
    const db = getMusicDb(env);
    const ownerRunId = crypto.randomUUID();
    expect(await claimBackfillLock(env.MUSIC_DB, ownerRunId)).toBe(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const startedAt = new Date();
    const scheduledTasks: Promise<unknown>[] = [];
    try {
      scheduled({} as ScheduledController, env, {
        waitUntil(task: Promise<unknown>) {
          scheduledTasks.push(task);
        },
      } as unknown as ExecutionContext);
      await Promise.all(scheduledTasks);
      const rows = await db
        .select()
        .from(backfillRuns)
        .where(eq(backfillRuns.runSource, "scheduled"));
      expect(rows.some((run) => run.createdAt >= startedAt)).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await releaseBackfillLock(env.MUSIC_DB, ownerRunId);
    }
  }, 30_000);

  it("updates imported source metadata once and preserves published editorial content", async () => {
    const db = getMusicDb(env);
    const url = "https://deadpartymedia.wordpress.com/2026/12/28/source-update-fixture/";
    await db.insert(posts).values({
      id: 901,
      title: "Local editorial title",
      slug: "local-editorial-title",
      category: "OTHER",
      excerpt: "Local excerpt",
      content: "Local edited body",
      authorId: admin.userId,
      status: "published",
      vertical: "music",
      tags: ["old-tag"],
      updatedAt: new Date("2026-12-28T00:00:00Z"),
    });
    await db.insert(postImportSources).values({
      postId: 901,
      sourceAuthorSlug: "old-author",
      sourceCategoriesJson: JSON.stringify(["Old"]),
      sourceModifiedAt: new Date("2026-12-28T00:00:00Z"),
      sourcePublishedAt: new Date("2026-12-28T00:00:00Z"),
      sourceUrl: url,
    });
    const draftUrl = "https://deadpartymedia.wordpress.com/2026/12/28/source-draft-fixture/";
    await db.insert(posts).values({
      id: 902,
      title: "Local draft title",
      slug: "local-editorial-draft",
      category: "OTHER",
      excerpt: "Local draft excerpt",
      content: "Local draft body",
      authorId: admin.userId,
      status: "draft",
      vertical: "music",
      tags: ["draft-old-tag"],
    });
    await db.insert(postImportSources).values({
      postId: 902,
      sourceAuthorSlug: "old-author",
      sourceCategoriesJson: JSON.stringify(["Old"]),
      sourceModifiedAt: new Date("2026-12-28T00:00:00Z"),
      sourcePublishedAt: new Date("2026-12-28T00:00:00Z"),
      sourceUrl: draftUrl,
    });
    const feed = {
      posts: [
        {
          ID: 630,
          title: "Source title changed",
          URL: url,
          excerpt: "Source excerpt changed",
          content: "<p>Source body changed</p>",
          date: "2026-12-28T00:00:00Z",
          modified: "2026-12-29T00:14:39Z",
          author: { name: "Petty Vandalism", nice_name: "pettyvandalism" },
          categories: { Updated: {} },
          tags: { "new-tag": {} },
        },
        {
          ID: 631,
          title: "Draft source title",
          URL: draftUrl,
          excerpt: "New source excerpt",
          content: "<p>New source body</p>",
          date: "2026-12-28T00:00:00Z",
          modified: "2026-12-29T01:00:00Z",
          author: { name: "Petty Vandalism", nice_name: "pettyvandalism" },
          categories: { Updated: {} },
          tags: { "new-draft-tag": {} },
        },
      ],
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(feed));

    const run = async () => {
      const runId = crypto.randomUUID();
      expect(await claimBackfillLock(env.MUSIC_DB, runId)).toBe(true);
      await db.insert(backfillRuns).values({
        runId,
        status: "running",
        totalPosts: 1,
        processedPosts: 0,
        results: [],
      });
      await using workflow = await introspectWorkflowInstance(env.BACKFILL, runId);
      await workflow.modify(async (modifier) => modifier.disableSleeps());
      await env.BACKFILL.create({
        id: runId,
        params: {
          runId,
          authorId: admin.userId,
          limit: 1,
          offset: 0,
          source: "wordpress",
          status: "published",
          preserveExistingStatus: true,
        },
      });
      await workflow.waitForStatus("complete");
      return (await workflow.getOutput()) as {
        results: Array<{ sourceMetadataUpdated?: boolean; tagsUpdated?: boolean }>;
      };
    };

    const firstResult = await run();
    const [afterFirst] = await db.select().from(posts).where(eq(posts.id, 901));
    const [sourceAfterFirst] = await db
      .select()
      .from(postImportSources)
      .where(eq(postImportSources.postId, 901));
    expect(firstResult.results[0]).toMatchObject({
      sourceMetadataUpdated: true,
      tagsUpdated: true,
    });
    expect(afterFirst?.title).toBe("Local editorial title");
    expect(afterFirst?.content).toBe("Local edited body");
    expect(afterFirst?.tags).toEqual(["new-tag"]);
    expect(sourceAfterFirst?.sourceModifiedAt?.toISOString()).toBe("2026-12-29T00:14:39.000Z");
    expect(firstResult.results[1]).toMatchObject({ status: "existing_draft_preserved" });
    const [draftAfterFirst] = await db.select().from(posts).where(eq(posts.id, 902));
    expect(draftAfterFirst?.status).toBe("draft");
    expect(draftAfterFirst?.content).toBe("Local draft body");

    const unchangedUpdatedAt = afterFirst?.updatedAt?.getTime();
    const secondResult = await run();
    const [afterSecond] = await db.select().from(posts).where(eq(posts.id, 901));
    expect(secondResult.results[0]).toMatchObject({
      sourceMetadataUpdated: false,
      tagsUpdated: false,
    });
    expect(secondResult.results[1]).toMatchObject({ status: "existing_draft_preserved" });
    expect(afterSecond?.updatedAt?.getTime()).toBe(unchangedUpdatedAt);
    expect(await db.select().from(posts).where(eq(posts.id, 901))).toHaveLength(1);
  }, 30_000);

  it("runs the native backfill Workflow without a Vercel dependency", async () => {
    const id = crypto.randomUUID();
    expect(await claimBackfillLock(env.MUSIC_DB, id)).toBe(true);
    await getMusicDb(env)
      .insert(backfillRuns)
      .values({ runId: id, status: "running", totalPosts: 0, processedPosts: 0, results: [] });
    await using workflow = await introspectWorkflowInstance(env.BACKFILL, id);
    await workflow.modify(async (modifier) => {
      await modifier.disableSleeps();
    });
    await env.BACKFILL.create({
      id,
      params: {
        runId: id,
        limit: 1,
        offset: 9999,
        authorId: admin.userId,
        status: "draft",
        source: "local_drafts",
      },
    });
    await workflow.waitForStatus("complete");
    expect(await workflow.getOutput()).toMatchObject({ processed: 0 });
  });
});
