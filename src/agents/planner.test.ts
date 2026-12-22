import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { Checkpoint } from "../types.js";
import { plan } from "./planner.js";
import { makeTempDir, cleanupTempDir, withCwd } from "../testing/fixtures.js";

function fetchOpenIssuesStub() {
  return mock.fn(async () => [
    { key: "new-1", rule: "typescript:S1", severity: "MAJOR", component: "c1", message: "m1" },
    {
      key: "already-fixed",
      rule: "typescript:S2",
      severity: "MINOR",
      component: "c2",
      message: "m2 (still reported by Sonar even though we already fixed it)",
    },
  ]);
}

function freshCheckpoint(): Checkpoint {
  return {
    projectKey: "proj",
    cycle: 0,
    issues: {
      "already-fixed": {
        key: "already-fixed",
        rule: "typescript:S2",
        severity: "MINOR",
        component: "c2",
        message: "stale",
        status: "fixed",
        attempts: 1,
        commitSha: "abc123",
        // Just landed: SonarQube may not have re-analysed the branch yet.
        fixedAt: new Date().toISOString(),
      },
    },
    updatedAt: "x",
    startedAt: "x",
  };
}

// plan() calls log(), which writes logs/run.log relative to process.cwd() -
// every test here must run from a throwaway temp dir, never the repo root.

test("plan() bumps the cycle and tracks every newly discovered issue", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint = freshCheckpoint();
      await plan(checkpoint, 10, { fetchOpenIssues: fetchOpenIssuesStub() });
      assert.equal(checkpoint.cycle, 1);
      assert.ok(checkpoint.issues["new-1"]);
      assert.equal(checkpoint.issues["new-1"].status, "pending");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("plan() does not re-queue a just-fixed issue while SonarQube catches up", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint = freshCheckpoint();
      const batch = await plan(checkpoint, 10, { fetchOpenIssues: fetchOpenIssuesStub() });

      assert.equal(checkpoint.issues["already-fixed"].status, "fixed", "fixed status must survive re-discovery");
      assert.ok(!batch.some((i) => i.key === "already-fixed"), "an already-fixed issue must not be handed back out");
      assert.ok(batch.some((i) => i.key === "new-1"));
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("plan() re-queues a 'fixed' issue SonarQube still reports open long after the fix", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint = freshCheckpoint();
      checkpoint.issues["already-fixed"].fixedAt = "2026-01-01T00:00:00Z";
      const batch = await plan(checkpoint, 10, { fetchOpenIssues: fetchOpenIssuesStub() });

      assert.equal(checkpoint.issues["already-fixed"].status, "pending");
      assert.ok(batch.some((i) => i.key === "already-fixed"), "a fix SonarQube never confirmed goes back in the queue");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("plan() respects the batch size limit", async () => {
  const fetchOpenIssues = mock.fn(async () => [
    { key: "a", rule: "r", severity: "MINOR", component: "c", message: "m" },
    { key: "b", rule: "r", severity: "MINOR", component: "c", message: "m" },
    { key: "c", rule: "r", severity: "MINOR", component: "c", message: "m" },
  ]);
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint = freshCheckpoint();
      const batch = await plan(checkpoint, 2, { fetchOpenIssues });
      assert.equal(batch.length, 2);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
