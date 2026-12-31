import type { BackfillInput, DedupeInput } from "@dpmedia/contracts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { resourceName } from "./resources";

const name = (base: string) =>
  Output.fromEffect(Effect.map(Alchemy.Stage, (stage) => resourceName(base, stage)));
const retainProduction = Alchemy.RemovalPolicy.retain(
  Effect.map(Alchemy.Stage, (stage) => stage === "production"),
);
const bindDomains = Config.Boolean("BIND_DOMAINS").pipe(Config.withDefault(false));

const previewHostname = (app: "arts" | "music" | "api", stage: string) => {
  // Single-level subdomains so Cloudflare Universal SSL covers preview stages
  // automatically (*.deadpartyarts.com and *.deadpartymedia.com).
  if (app === "arts") return `${stage}.deadpartyarts.com`;
  if (app === "api") return `${stage}-api.deadpartymedia.com`;
  return `${stage}.deadpartymedia.com`;
};

const appUrl = (app: "arts" | "music") =>
  Effect.gen(function* () {
    const local = (yield* Alchemy.ProviderMode.defaultProviderMode) === "local";
    const stage = yield* Alchemy.Stage;
    const subdomain = yield* Config.String("WORKERS_SUBDOMAIN").pipe(
      Config.withDefault("rocktown-labs"),
    );
    const useCustomDomains = yield* bindDomains;
    const fallback = local
      ? `http://localhost:${app === "arts" ? 3002 : 3001}`
      : stage === "production"
        ? `https://${app === "arts" ? "deadpartyarts.com" : "www.deadpartymedia.com"}`
        : useCustomDomains
          ? `https://${previewHostname(app, stage)}`
          : `https://${resourceName(app === "arts" ? "deadpartyarts" : "deadpartymedia", stage)}.${subdomain}.workers.dev`;
    return yield* Config.String(app === "arts" ? "ARTS_APP_URL" : "WEB_APP_URL").pipe(
      Config.withDefault(fallback),
    );
  });
const trustedOrigins = Effect.gen(function* () {
  const fallback = [yield* appUrl("arts"), yield* appUrl("music")];
  if ((yield* Alchemy.Stage) === "production") fallback.push("https://deadpartymedia.com");
  return yield* Config.String("TRUSTED_ORIGINS").pipe(Config.withDefault(fallback.join(",")));
});
// Domain attachment changes DNS. Disabled in local dev; enabled via BIND_DOMAINS=true
// for production and isolated single-level preview subdomains.
const domain = (app: "arts" | "music" | "api") =>
  Effect.gen(function* () {
    const local = (yield* Alchemy.ProviderMode.defaultProviderMode) === "local";
    if (local || !(yield* bindDomains)) return undefined;
    const stage = yield* Alchemy.Stage;
    if (stage !== "production") {
      return { name: previewHostname(app, stage) };
    }
    if (app === "api") return { name: "api.deadpartymedia.com" };
    return app === "arts"
      ? { name: "deadpartyarts.com", redirects: ["arts.deadpartymedia.com"] }
      : { name: "www.deadpartymedia.com", redirects: ["deadpartymedia.com"] };
  });

const mailFrom = Config.String("MAIL_FROM").pipe(Config.withDefault("noreply@deadpartymedia.com"));
const configureMailSender = Effect.gen(function* () {
  const zoneId = yield* Config.String("MAIL_SENDING_ZONE_ID").pipe(Config.withDefault(""));
  // Only manage the production sending subdomain so preview deploy/destroy
  // cycles never collide with or remove production email DNS records.
  if (
    zoneId &&
    (yield* Alchemy.Stage) === "production" &&
    (yield* Alchemy.ProviderMode.defaultProviderMode) !== "local"
  ) {
    const from = yield* mailFrom;
    const [mailbox, sendingDomain, extra] = from.split("@");
    if (!mailbox || !sendingDomain || extra !== undefined) {
      return yield* Effect.die(new Error("MAIL_FROM must be a single email address"));
    }
    yield* Cloudflare.Email.SendingSubdomain("auth-mail-sender", {
      zoneId,
      name: sendingDomain,
      previewEnabled: false,
    }).pipe(retainProduction);
  }
});

export const artsDatabase = Cloudflare.D1.Database("arts-db", {
  name: name("deadpartyarts"),
  migrations: "../db/migrations/arts",
}).pipe(retainProduction);
export const musicDatabase = Cloudflare.D1.Database("music-db", {
  name: name("deadpartymedia"),
  migrations: "../db/migrations/music",
}).pipe(retainProduction);
export const authDatabase = Cloudflare.D1.Database("auth-db", {
  name: name("deadparty-auth"),
  migrations: "../auth/migrations",
}).pipe(retainProduction);

// Explicit physical names support adoption of existing buckets. Inspect their
// configuration first: adopting a resource also assumes ownership of its settings.
export const artsMedia = Cloudflare.R2.Bucket(
  "arts-media",
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return {
      forceDestroy: stage !== "production",
      name: Output.fromEffect(
        Effect.gen(function* () {
          const base = yield* Config.String("ARTS_BUCKET_NAME").pipe(
            Config.withDefault("deadpartyarts"),
          );
          return resourceName(base, stage);
        }).pipe(Effect.orDie),
      ),
      cors: Output.fromEffect(
        Effect.gen(function* () {
          const origin = yield* appUrl("arts");
          const allowedOrigins = Array.from(new Set([origin, "http://localhost:3000"]));
          return [
            {
              allowedOrigins,
              allowedMethods: ["GET", "PUT", "POST"] as ("GET" | "PUT" | "POST")[],
              allowedHeaders: ["Content-Type", "x-amz-*"],
              maxAgeSeconds: 3600,
            },
          ];
        }).pipe(Effect.orDie),
      ),
      publicAccess: true,
      lifecycleRules: [
        {
          id: "Default Multipart Abort Rule",
          enabled: true,
          abortMultipartUploadsTransition: { condition: { type: "Age" as const, maxAge: 604800 } },
        },
      ],
    };
  }),
).pipe(retainProduction);
export const musicMedia = Cloudflare.R2.Bucket(
  "music-media",
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return {
      forceDestroy: stage !== "production",
      name: Output.fromEffect(
        Effect.gen(function* () {
          const base = yield* Config.String("MUSIC_BUCKET_NAME").pipe(
            Config.withDefault("deadpartymedia"),
          );
          return resourceName(base, stage);
        }).pipe(Effect.orDie),
      ),
    };
  }),
).pipe(retainProduction);

export const api = Cloudflare.Worker("api", {
  name: name("deadparty-api"),
  main: "../../apps/api/src/index.ts",
  domain: Output.fromEffect(domain("api").pipe(Effect.orDie)),
  compatibility: { date: "2026-03-17", flags: ["nodejs_compat"] },
  crons: Output.fromEffect(
    Config.Boolean("WORDPRESS_SYNC_SCHEDULE_ENABLED")
      .pipe(Config.withDefault(false))
      .pipe(
        Effect.map((enabled) => (enabled ? ["0 * * * *"] : [])),
        Effect.orDie,
      ),
  ),
  env: {
    BACKFILL: Effect.map(Alchemy.Stage, (stage) =>
      Cloudflare.Workflow<BackfillInput>("backfill", {
        className: "WordPressBackfill",
        workflowName: resourceName("deadparty-backfill", stage),
      }),
    ),
    DEDUPE: Effect.map(Alchemy.Stage, (stage) =>
      Cloudflare.Workflow<DedupeInput>("dedupe", {
        className: "PostDedupe",
        workflowName: resourceName("deadparty-dedupe", stage),
      }),
    ),
    AI: Cloudflare.Workers.AI(),
    AI_MODEL: Config.String("AI_MODEL").pipe(
      Config.withDefault("@cf/meta/llama-4-scout-17b-16e-instruct"),
    ),
    GOOGLE_CLIENT_ID: Config.String("GOOGLE_CLIENT_ID").pipe(Config.withDefault("")),
    GOOGLE_CLIENT_SECRET: Config.Redacted("GOOGLE_CLIENT_SECRET").pipe(Config.withDefault("")),
    EMAIL: Cloudflare.Email.SendEmail("EMAIL"),
    MAIL_FROM: mailFrom,
    ARTS_DB: artsDatabase,
    MUSIC_DB: musicDatabase,
    AUTH_DB: authDatabase,
    ARTS_MEDIA: artsMedia,
    MUSIC_MEDIA: musicMedia,
    BETTER_AUTH_SECRET: Config.Redacted("BETTER_AUTH_SECRET"),
    BETTER_AUTH_URL: Cloudflare.Worker.URL,
    TRUSTED_ORIGINS: Output.fromEffect(trustedOrigins.pipe(Effect.orDie)),
    ARTS_APP_URL: Output.fromEffect(appUrl("arts").pipe(Effect.orDie)),
    WEB_APP_URL: Output.fromEffect(appUrl("music").pipe(Effect.orDie)),
    CLOUDFLARE_R2_PUBLIC_URL: Config.String("ARTS_MEDIA_URL").pipe(Config.withDefault("")),
    MUSIC_MEDIA_URL: Config.String("MUSIC_MEDIA_URL").pipe(Config.withDefault("")),
    SPOTIFY_CLIENT_ID: Config.Redacted("SPOTIFY_CLIENT_ID").pipe(Config.withDefault("")),
    SPOTIFY_CLIENT_SECRET: Config.Redacted("SPOTIFY_CLIENT_SECRET").pipe(Config.withDefault("")),
    FW_API_URL: Config.String("FW_API_URL").pipe(
      Config.withDefault("https://storefront-api.fourthwall.com/v1"),
    ),
    FW_STOREFRONT_TOKEN: Config.Redacted("FW_STOREFRONT_TOKEN").pipe(Config.withDefault("")),
    FW_CHECKOUT_URL: Config.String("FW_CHECKOUT_URL").pipe(Config.withDefault("")),
    FW_ARTS_COLLECTION_ID: Config.String("FW_ARTS_COLLECTION_ID").pipe(Config.withDefault("")),
  },
  dev: { port: 3000 },
});
export type ApiEnv = Cloudflare.InferEnv<typeof api>;

export const arts = Cloudflare.Website.Vite("arts", {
  name: name("deadpartyarts"),
  domain: Output.fromEffect(domain("arts").pipe(Effect.orDie)),
  rootDir: "../../apps/arts",
  compatibility: { date: "2026-03-17", flags: ["nodejs_compat"] },
  env: {
    API: api,
    VITE_SENTRY_DSN: Config.String("VITE_SENTRY_DSN").pipe(Config.withDefault("")),
  },
  dev: { port: 3002 },
});
export type ArtsEnv = Cloudflare.InferEnv<typeof arts>;

export const web = Cloudflare.Website.Vite("web", {
  name: name("deadpartymedia"),
  domain: Output.fromEffect(domain("music").pipe(Effect.orDie)),
  rootDir: "../../apps/web",
  compatibility: { date: "2026-03-17", flags: ["nodejs_compat"] },
  env: {
    API: api,
    VITE_POSTHOG_KEY: Config.String("VITE_POSTHOG_KEY").pipe(Config.withDefault("")),
    VITE_POSTHOG_HOST: Config.String("VITE_POSTHOG_HOST").pipe(
      Config.withDefault("https://us.posthog.com"),
    ),
    VITE_SENTRY_DSN: Config.String("VITE_SENTRY_DSN").pipe(Config.withDefault("")),
  },
  dev: { port: 3001 },
});
export type WebEnv = Cloudflare.InferEnv<typeof web>;

export default Alchemy.Stack(
  "deadparty",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    yield* configureMailSender;
    const stage = yield* Alchemy.Stage;
    const local = (yield* Alchemy.ProviderMode.defaultProviderMode) === "local";
    const deployAppsRaw = yield* Config.String("DEPLOY_APPS").pipe(Config.withDefault("all"));
    const selectedApps = new Set(
      deployAppsRaw
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    );
    const deployAll = local || stage === "production" || selectedApps.has("all");
    const shouldDeployArts = deployAll || selectedApps.has("arts");
    const shouldDeployWeb = deployAll || selectedApps.has("web");

    const backend = yield* api;
    const artsApp = shouldDeployArts ? yield* arts : undefined;
    const webApp = shouldDeployWeb ? yield* web : undefined;
    const github = yield* GitHub.GitHubEnv;

    if (github?.pr) {
      const artsLine = artsApp
        ? Output.interpolate`| **Dead Party Arts** | ${artsApp.url} |\n`
        : "";
      const webLine = webApp ? Output.interpolate`| **Dead Party Media** | ${webApp.url} |\n` : "";
      yield* GitHub.Comment("preview-comment", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`
          ## Preview Deployed (\`${stage}\`)

          | App | Preview URL |
          | --- | --- |
          ${artsLine}${webLine}| **API** | ${backend.url} |

          Built from commit \`${github.sha.slice(0, 7)}\`.

          ---
          _Updates automatically on each push. Preview resources are destroyed when this PR closes._
        `,
      });
    }

    return {
      api: backend.url,
      ...(artsApp ? { arts: artsApp.url } : {}),
      ...(webApp ? { web: webApp.url } : {}),
    };
  }),
);
