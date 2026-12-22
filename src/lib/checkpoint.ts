import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Checkpoint, TrackedIssue } from "../types.js";

const CHECKPOINT_PATH = "state/checkpoint.json";

/**
 * Checkpoints are written atomically (write-temp, then rename) so that a
 * process killed mid-write never leaves a half-written, unparseable file.
 * This is what makes the "pull-the-plug" test safe: the worst case after a
 * kill is "lost the last few milliseconds of work", never "corrupt state".
 */
export async function loadCheckpoint(projectKey: string): Promise<Checkpoint> {
  try {
    const raw = await readFile(CHECKPOINT_PATH, "utf8");
    const parsed = JSON.parse(raw) as Checkpoint;
    if (parsed.projectKey !== projectKey) {
      throw new Error(
        `Checkpoint is for project "${parsed.projectKey}", not "${projectKey}". ` +
          `Move or delete ${CHECKPOINT_PATH} to start a fresh project.`
      );
    }
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      const now = new Date().toISOString();
      return { projectKey, cycle: 0, issues: {}, updatedAt: now, startedAt: now };
    }
    throw err;
  }
}

export async function saveCheckpoint(checkpoint: Checkpoint): Promise<void> {
  checkpoint.updatedAt = new Date().toISOString();
  await mkdir(dirname(CHECKPOINT_PATH), { recursive: true });
  const tmpPath = `${CHECKPOINT_PATH}.tmp-${process.pid}`;
  await writeFile(tmpPath, JSON.stringify(checkpoint, null, 2), "utf8");
  // rename() is atomic on the same filesystem on both POSIX and NTFS -
  // there is no instant at which the real file is partially written.
  await rename(tmpPath, CHECKPOINT_PATH);
}

/** How long a just-committed fix gets before SonarQube's own backlog is
 * trusted over it. SonarQube Cloud re-analyses the branch asynchronously
 * after a push, so for a short while a genuinely fixed issue can still be
 * listed as open. */
export const REOPEN_GRACE_MS = 60 * 60 * 1000;

/** Merge newly-discovered Sonar issues into the checkpoint without touching
 * issues already in flight or given up on. The one exception: an issue
 * marked "fixed" that SonarQube still reports open after the grace window
 * was never really fixed (for example, a fix that changed no code), so it
 * goes back in the queue instead of being counted as a win forever.
 * Returns the keys that were reopened. */
export function mergeDiscoveredIssues(
  checkpoint: Checkpoint,
  discovered: Omit<TrackedIssue, "status" | "attempts">[],
  now: number = Date.now()
): string[] {
  const reopened: string[] = [];
  for (const issue of discovered) {
    const existing = checkpoint.issues[issue.key];
    if (!existing) {
      checkpoint.issues[issue.key] = { ...issue, status: "pending", attempts: 0 };
      continue;
    }
    const fixedAt = existing.fixedAt ? Date.parse(existing.fixedAt) : Number.NaN;
    const graceOver = Number.isNaN(fixedAt) || now - fixedAt >= REOPEN_GRACE_MS;
    if (existing.status === "fixed" && graceOver) {
      existing.status = "pending";
      existing.attempts = 0;
      existing.lastError = `SonarQube still reports this issue open after commit ${existing.commitSha ?? "(unknown)"}; reopened`;
      delete existing.fixedAt;
      delete existing.commitSha;
      reopened.push(issue.key);
    }
  }
  return reopened;
}

/** The whole point of resumability: pick up exactly where the last run left
 * off. Anything "in_progress" when we died gets retried from scratch - it is
 * never assumed to be half-applied, because fixer.ts only ever commits a fix
 * after verifier.ts confirms it, so "in_progress" always means "not landed". */
export function nextPendingIssues(checkpoint: Checkpoint, limit: number): TrackedIssue[] {
  return Object.values(checkpoint.issues)
    .filter((issue) => issue.status === "pending" || issue.status === "in_progress")
    .slice(0, limit);
}

export function summarize(checkpoint: Checkpoint) {
  const all = Object.values(checkpoint.issues);
  return {
    total: all.length,
    fixed: all.filter((i) => i.status === "fixed").length,
    failed: all.filter((i) => i.status === "failed").length,
    skipped: all.filter((i) => i.status === "skipped").length,
    pending: all.filter((i) => i.status === "pending" || i.status === "in_progress").length,
  };
}
