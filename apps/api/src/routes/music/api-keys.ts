import { createAuth, createIdentityDatabase } from "@dpmedia/auth";
import { apikey, user } from "@dpmedia/auth/schema";
import { zValidator } from "@hono/zod-validator";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { requireRole } from "../../auth";
import type { AppEnv } from "../../bindings";

const KEY_ADMINS = ["super_admin"] as const;

/**
 * API keys for agents (Better Auth `apiKey` plugin). Only super_admins manage them, here; the
 * plugin's own HTTP endpoints are disabled. A key acts as the super_admin who created it.
 */
export const musicApiKeysRoutes = new Hono<AppEnv>()
  .get("/admin/api-keys", async (c) => {
    requireRole(c, KEY_ADMINS);
    c.header("Cache-Control", "private, no-store");
    const rows = await createIdentityDatabase(c.env.AUTH_DB)
      .select({
        id: apikey.id,
        name: apikey.name,
        start: apikey.start,
        ownerId: apikey.referenceId,
        ownerName: user.name,
        enabled: apikey.enabled,
        createdAt: apikey.createdAt,
        lastRequest: apikey.lastRequest,
        expiresAt: apikey.expiresAt,
      })
      .from(apikey)
      .innerJoin(user, eq(user.id, apikey.referenceId))
      .orderBy(desc(apikey.createdAt));
    return c.json({
      keys: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.getTime(),
        expiresAt: row.expiresAt?.getTime() ?? null,
        lastRequest: row.lastRequest?.getTime() ?? null,
      })),
    });
  })
  .post(
    "/admin/api-keys",
    zValidator(
      "json",
      z.object({
        name: z.string().trim().min(1).max(80),
        expiresInDays: z.number().int().min(1).max(366).nullable().optional(),
      }),
    ),
    async (c) => {
      const caller = requireRole(c, KEY_ADMINS);
      const { name, expiresInDays } = c.req.valid("json");
      // Server-side call (no request headers): the plugin trusts `userId` in the body.
      const created = await createAuth(c.env).api.createApiKey({
        body: {
          name,
          userId: caller.userId,
          expiresIn: expiresInDays ? expiresInDays * 24 * 60 * 60 : null,
        },
      });
      c.header("Cache-Control", "private, no-store");
      // The full key is only ever returned here, once.
      return c.json({ id: created.id, key: created.key, name: created.name }, 201);
    },
  )
  .delete(
    "/admin/api-keys/:id",
    zValidator("param", z.object({ id: z.string().min(1).max(128) })),
    async (c) => {
      requireRole(c, KEY_ADMINS);
      const deleted = await createIdentityDatabase(c.env.AUTH_DB)
        .delete(apikey)
        .where(eq(apikey.id, c.req.valid("param").id))
        .returning({ id: apikey.id });
      return deleted.length > 0
        ? c.json({ success: true as const })
        : c.json({ error: "API key not found" }, 404);
    },
  );
