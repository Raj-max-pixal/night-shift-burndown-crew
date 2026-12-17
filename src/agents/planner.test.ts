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

test("plan() never re-queues an issue Sonar still reports if we already fixed it", async () => {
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
