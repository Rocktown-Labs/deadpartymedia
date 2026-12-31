import type { BackfillInput } from "@dpmedia/contracts";
import { backfillRuns } from "@dpmedia/db/schema";
import type { Bindings } from "../bindings";
import { getMusicDb } from "../db";

const LOCK_NAME = "wordpress_backfill";
const LEASE_MS = 2 * 60 * 60 * 1000;

export type BackfillRequest = Omit<BackfillInput, "runId">;
export type BackfillRunSource = "manual" | "scheduled";

export async function claimBackfillLock(database: D1Database, runId: string): Promise<boolean> {
  const now = Date.now();
  const cutoff = now - LEASE_MS;
  const claim = await database
    .prepare(
      `INSERT INTO backfill_sync_locks (name, run_id, lease_expires_at, updated_at)
       SELECT ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM backfill_runs
         WHERE status = 'running'
           AND updated_at >= ?
           AND (run_source IS NULL OR run_source IN ('manual', 'scheduled'))
       )
       ON CONFLICT(name) DO UPDATE SET
         run_id = excluded.run_id,
         lease_expires_at = excluded.lease_expires_at,
         updated_at = excluded.updated_at
       WHERE backfill_sync_locks.lease_expires_at <= ?
       RETURNING run_id`,
    )
    .bind(LOCK_NAME, runId, now + LEASE_MS, now, cutoff, now)
    .first<{ run_id: string }>();
  return claim?.run_id === runId;
}

export async function startBackfill(
  env: Bindings,
  input: BackfillRequest,
  runSource: BackfillRunSource = "manual",
): Promise<string | null> {
  const runId = crypto.randomUUID();
  if (!(await claimBackfillLock(env.MUSIC_DB, runId))) return null;

  const db = getMusicDb(env);
  const workflowInput: BackfillInput = { ...input, runId };
  try {
    await db.insert(backfillRuns).values({
      runId,
      runSource,
      status: "running",
      totalPosts: input.limit,
      processedPosts: 0,
      results: [],
    });
  } catch (error) {
    await releaseBackfillLock(env.MUSIC_DB, runId);
    throw error;
  }

  try {
    await env.BACKFILL.create({ id: runId, params: workflowInput });
    return runId;
  } catch (error) {
    // Workflow creation can fail after the instance has been persisted. Confirm
    // by deterministic ID before reporting success or releasing the lease.
    try {
      await env.BACKFILL.get(runId);
      return runId;
    } catch (verificationError) {
      // A failed lookup is not proof that create failed. Keep the running row
      // and lease until it expires so a possibly-live instance cannot overlap.
      console.error(
        JSON.stringify({
          event: "backfill_create_unverified",
          runId,
          error: error instanceof Error ? error.message : String(error),
          verificationError:
            verificationError instanceof Error
              ? verificationError.message
              : String(verificationError),
        }),
      );
      throw error;
    }
  }
}

export async function refreshBackfillLock(database: D1Database, runId: string): Promise<boolean> {
  const now = Date.now();
  const lock = await database
    .prepare(
      "UPDATE backfill_sync_locks SET lease_expires_at = ?, updated_at = ? WHERE name = ? AND run_id = ? RETURNING run_id",
    )
    .bind(now + LEASE_MS, now, LOCK_NAME, runId)
    .first<{ run_id: string }>();
  return lock?.run_id === runId;
}

export async function releaseBackfillLock(database: D1Database, runId: string): Promise<void> {
  await database
    .prepare("DELETE FROM backfill_sync_locks WHERE name = ? AND run_id = ?")
    .bind(LOCK_NAME, runId)
    .run();
}
