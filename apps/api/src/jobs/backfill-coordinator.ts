import type { BackfillInput } from "@dpmedia/contracts";
import { backfillRuns } from "@dpmedia/db/schema";
import { eq } from "drizzle-orm";
import type { Bindings } from "../bindings";
import { getMusicDb } from "../db";

const LOCK_NAME = "wordpress_backfill";
const LEASE_MS = 2 * 60 * 60 * 1000;

export type BackfillRequest = Omit<BackfillInput, "runId">;

export async function claimBackfillLock(database: D1Database, runId: string): Promise<boolean> {
  const now = Date.now();
  const cutoff = now - LEASE_MS;
  const claim = await database
    .prepare(
      `INSERT INTO backfill_sync_locks (name, run_id, lease_expires_at, updated_at)
       SELECT ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM backfill_runs
         WHERE status = 'running' AND updated_at >= ?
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

export async function startBackfill(env: Bindings, input: BackfillRequest): Promise<string | null> {
  const runId = crypto.randomUUID();
  if (!(await claimBackfillLock(env.MUSIC_DB, runId))) return null;

  const db = getMusicDb(env);
  const workflowInput: BackfillInput = { ...input, runId };
  try {
    await db.insert(backfillRuns).values({
      runId,
      status: "running",
      totalPosts: input.limit,
      processedPosts: 0,
      results: [],
    });
    await env.BACKFILL.create({ id: runId, params: workflowInput });
    return runId;
  } catch (error) {
    await db
      .update(backfillRuns)
      .set({
        status: "failed",
        results: { error: "Workflow could not be started" },
        updatedAt: new Date(),
      })
      .where(eq(backfillRuns.runId, runId));
    await releaseBackfillLock(env.MUSIC_DB, runId);
    throw error;
  }
}

export async function refreshBackfillLock(database: D1Database, runId: string): Promise<void> {
  const now = Date.now();
  await database
    .prepare(
      "UPDATE backfill_sync_locks SET lease_expires_at = ?, updated_at = ? WHERE name = ? AND run_id = ?",
    )
    .bind(now + LEASE_MS, now, LOCK_NAME, runId)
    .run();
}

export async function releaseBackfillLock(database: D1Database, runId: string): Promise<void> {
  await database
    .prepare("DELETE FROM backfill_sync_locks WHERE name = ? AND run_id = ?")
    .bind(LOCK_NAME, runId)
    .run();
}

export async function isBackfillLockHeld(database: D1Database, runId: string): Promise<boolean> {
  const lock = await database
    .prepare("SELECT run_id FROM backfill_sync_locks WHERE name = ? AND run_id = ?")
    .bind(LOCK_NAME, runId)
    .first<{ run_id: string }>();
  return lock?.run_id === runId;
}
