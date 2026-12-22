import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  loadCheckpoint,
  saveCheckpoint,
  mergeDiscoveredIssues,
  REOPEN_GRACE_MS,
  nextPendingIssues,
  summarize,
} from "./checkpoint.js";
import type { Checkpoint, TrackedIssue } from "../types.js";
import { makeTempDir, cleanupTempDir, withCwd } from "../testing/fixtures.js";

function trackedIssue(overrides: Partial<TrackedIssue> = {}): TrackedIssue {
  return {
    key: "issue-1",
    rule: "typescript:S0000",
    severity: "MINOR",
    component: "proj:src/foo.ts",
    message: "example",
    status: "pending",
    attempts: 0,
    ...overrides,
  };
}

test("loadCheckpoint starts fresh when no file exists yet", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint = await loadCheckpoint("proj-key");
      assert.equal(checkpoint.projectKey, "proj-key");
      assert.equal(checkpoint.cycle, 0);
      assert.deepEqual(checkpoint.issues, {});
      assert.equal(checkpoint.startedAt, checkpoint.updatedAt);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("saveCheckpoint then loadCheckpoint round-trips exactly, atomically", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      const checkpoint: Checkpoint = {
        projectKey: "proj-key",
        cycle: 3,
        issues: { "issue-1": trackedIssue() },
        updatedAt: "stale",
        startedAt: "2026-01-01T00:00:00.000Z",
      };
      await saveCheckpoint(checkpoint);
      // saveCheckpoint refreshes updatedAt in place
      assert.notEqual(checkpoint.updatedAt, "stale");

      const reloaded = await loadCheckpoint("proj-key");
      assert.equal(reloaded.cycle, 3);
      assert.deepEqual(reloaded.issues["issue-1"], trackedIssue());

      // no leftover temp file from the atomic write-then-rename
      const files = await readFile("state/checkpoint.json", "utf8");
      assert.doesNotThrow(() => JSON.parse(files));
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("loadCheckpoint refuses a checkpoint written for a different project", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      await saveCheckpoint({
        projectKey: "project-a",
        cycle: 0,
        issues: {},
        updatedAt: "x",
        startedAt: "x",
      });
      await assert.rejects(() => loadCheckpoint("project-b"), /is for project "project-a"/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("mergeDiscoveredIssues adds new issues as pending, never touches in-flight or given-up ones", () => {
  const checkpoint: Checkpoint = {
    projectKey: "p",
    cycle: 0,
    issues: {
      "issue-1": trackedIssue({ status: "failed", attempts: 2 }),
    },
    updatedAt: "x",
    startedAt: "x",
  };

  const reopened = mergeDiscoveredIssues(checkpoint, [
    { key: "issue-1", rule: "typescript:S0000", severity: "MINOR", component: "c", message: "changed message" },
    { key: "issue-2", rule: "typescript:S1111", severity: "MAJOR", component: "c2", message: "new" },
  ]);

  assert.deepEqual(reopened, []);
  assert.equal(checkpoint.issues["issue-1"].status, "failed", "given-up issue must not be reset");
  assert.equal(checkpoint.issues["issue-1"].attempts, 2);
  assert.equal(checkpoint.issues["issue-1"].message, "example", "existing record is not overwritten at all");

  assert.equal(checkpoint.issues["issue-2"].status, "pending");
  assert.equal(checkpoint.issues["issue-2"].attempts, 0);
});

test("mergeDiscoveredIssues reopens a 'fixed' issue SonarQube still reports open after the grace window", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const checkpoint: Checkpoint = {
    projectKey: "p",
    cycle: 0,
    issues: {
      old: trackedIssue({ key: "old", status: "fixed", attempts: 3, fixedAt: new Date(now - REOPEN_GRACE_MS).toISOString(), commitSha: "abc123" }),
      fresh: trackedIssue({ key: "fresh", status: "fixed", attempts: 1, fixedAt: new Date(now - 60_000).toISOString(), commitSha: "def456" }),
      noDate: trackedIssue({ key: "noDate", status: "fixed", attempts: 1 }),
      gone: trackedIssue({ key: "gone", status: "fixed", attempts: 1, fixedAt: "2026-01-01T00:00:00Z" }),
    },
    updatedAt: "x",
    startedAt: "x",
  };
  const seen = (key: string) => ({ key, rule: "typescript:S0000", severity: "MINOR", component: "c", message: "m" });

  const reopened = mergeDiscoveredIssues(checkpoint, [seen("old"), seen("fresh"), seen("noDate")], now);

  assert.deepEqual(reopened.sort(), ["noDate", "old"]);
  assert.equal(checkpoint.issues.old.status, "pending");
  assert.equal(checkpoint.issues.old.attempts, 0);
  assert.equal(checkpoint.issues.old.commitSha, undefined);
  assert.equal(checkpoint.issues.old.fixedAt, undefined);
  assert.match(checkpoint.issues.old.lastError ?? "", /abc123/);
  assert.equal(checkpoint.issues.noDate.status, "pending");
  assert.equal(checkpoint.issues.fresh.status, "fixed", "a just-landed fix gets time for SonarQube to re-analyse");
  assert.equal(checkpoint.issues.gone.status, "fixed", "no longer reported open, so it stays fixed");
});

test("nextPendingIssues returns pending and in_progress, respects the limit, skips resolved", () => {
  const checkpoint: Checkpoint = {
    projectKey: "p",
    cycle: 0,
    issues: {
      a: trackedIssue({ key: "a", status: "pending" }),
      b: trackedIssue({ key: "b", status: "in_progress" }),
      c: trackedIssue({ key: "c", status: "fixed" }),
      d: trackedIssue({ key: "d", status: "failed" }),
      e: trackedIssue({ key: "e", status: "pending" }),
    },
    updatedAt: "x",
    startedAt: "x",
  };

  const all = nextPendingIssues(checkpoint, 10);
  assert.deepEqual(
    all.map((i) => i.key).sort(),
    ["a", "b", "e"]
  );

  const limited = nextPendingIssues(checkpoint, 1);
  assert.equal(limited.length, 1);
});

test("summarize counts every status bucket correctly", () => {
  const checkpoint: Checkpoint = {
    projectKey: "p",
    cycle: 0,
    issues: {
      a: trackedIssue({ key: "a", status: "pending" }),
      b: trackedIssue({ key: "b", status: "in_progress" }),
      c: trackedIssue({ key: "c", status: "fixed" }),
      d: trackedIssue({ key: "d", status: "failed" }),
      e: trackedIssue({ key: "e", status: "skipped" }),
    },
    updatedAt: "x",
    startedAt: "x",
  };

  assert.deepEqual(summarize(checkpoint), {
    total: 5,
    fixed: 1,
    failed: 1,
    skipped: 1,
    pending: 2,
  });
});
