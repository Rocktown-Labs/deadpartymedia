import type { Bindings } from "../bindings";
import { startBackfill } from "./backfill-coordinator";

/**
 * Hourly WordPress.com polling reuses the same Workflow and coordinator as the
 * authenticated admin action. The two-hour lease is refreshed by Workflow progress.
 */
export async function runScheduledWordPressSync(env: Bindings): Promise<void> {
  const runId = await startBackfill(
    env,
    {
      authorId: "wordpress-sync",
      limit: 100,
      offset: 0,
      source: "wordpress",
      status: "published",
      preserveExistingStatus: true,
    },
    "scheduled",
  );

  if (runId) {
    console.info(JSON.stringify({ event: "wordpress_sync_started", runId }));
  } else {
    console.info(JSON.stringify({ event: "wordpress_sync_skipped", reason: "backfill_busy" }));
  }
}
