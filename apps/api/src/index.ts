import { createAuth } from "@dpmedia/auth";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { API_KEY_PATHS, sessionAuth } from "./auth";
import type { AppEnv, Bindings } from "./bindings";
import { artsRouter } from "./routes/arts";
import { googleSignInStart, ssoRouter } from "./routes/sso";
import { musicRouter } from "./routes/music";
import { runScheduledWordPressSync } from "./jobs/wordpress-scheduler";

const base = new Hono<AppEnv>()
  .use("*", secureHeaders())
  // API keys only post shows. Better Auth's api-key plugin turns `x-api-key` into the owner's
  // session on ANY route (including /api/auth/* and /sso/*), so reject keys everywhere else here,
  // before any route runs.
  .use("*", async (c, next) => {
    if (c.req.raw.headers.has("x-api-key") && !API_KEY_PATHS.has(c.req.path)) {
      throw new HTTPException(403, { message: "API keys can only be used to post shows" });
    }
    await next();
  })
  .use("*", async (c, next) => {
    const allowed = [
      ...c.env.TRUSTED_ORIGINS.split(",").map((origin) => origin.trim()),
      new URL(c.env.BETTER_AUTH_URL).origin,
    ];
    const origin = c.req.header("origin");
    if (
      origin &&
      !allowed.includes(origin) &&
      origin !== "deadparty://" &&
      !["GET", "HEAD", "OPTIONS"].includes(c.req.method)
    )
      throw new HTTPException(403, { message: "Origin is not allowed" });
    return cors({
      origin: (origin) => (allowed.includes(origin) ? origin : null),
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    })(c, next);
  })
  .on(["GET", "POST"], "/api/auth/*", async (c) => {
    if (
      c.req.method === "POST" &&
      c.req.path === "/api/auth/sign-in/social" &&
      c.req.header("x-deadparty-origin")
    ) {
      const body = (await c.req.raw.clone().json()) as {
        provider?: string;
        callbackURL?: unknown;
        idToken?: unknown;
      };
      if (body.provider === "google" && !body.idToken) return googleSignInStart(c, body);
    }
    return createAuth(c.env, c.req.raw).handler(c.req.raw);
  })
  .get("/healthz", (c) => c.json({ status: "ok" as const }))
  .use("/arts/*", sessionAuth("arts"))
  .use("/music/*", sessionAuth("music"));

export const app = base
  .route("/sso", ssoRouter)
  .route("/arts", artsRouter)
  .route("/music", musicRouter);
app.onError((error, c) => {
  if (error instanceof HTTPException) {
    if (error.res) return error.getResponse();
    return c.json({ error: error.message }, error.status);
  }
  console.error(
    JSON.stringify({
      event: "request_failed",
      method: c.req.method,
      path: c.req.path,
      error: error instanceof Error ? error.message : "Unknown error",
    }),
  );
  return c.json({ error: "Internal server error" }, 500);
});
export type AppType = typeof app;
export type ArtsApiType = typeof artsRouter;
export default app;

export function scheduled(
  _controller: ScheduledController,
  env: Bindings,
  context: ExecutionContext,
) {
  context.waitUntil(
    runScheduledWordPressSync(env).catch((error) => {
      console.error(
        JSON.stringify({
          event: "wordpress_sync_schedule_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }),
  );
}

export type MusicApiType = typeof musicRouter;

export { PostDedupe } from "./jobs/post-dedupe";
export { WordPressBackfill } from "./jobs/wordpress-backfill";
