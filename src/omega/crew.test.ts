import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { Checkpoint, TrackedIssue } from "../types.js";
import { reconcileStuckIssues } from "./crew.js";

function checkpointWith(issues: Checkpoint["issues"]): Checkpoint {
  return { projectKey: "proj-x", cycle: 1, issues, updatedAt: "x", startedAt: "2026-01-01T00:00:00.000Z" };
}

function inProgressIssue(attempts: number): TrackedIssue {
  return {
    key: "k1",
    rule: "typescript:S1",
    severity: "MINOR",
    component: "proj:src/a.ts",
    message: "m",
    status: "in_progress",
    attempts,
  };
}

/**
 * These cover the real failure mode seen in a live 5+ hour run: the
 * Verifier agent (an LLM) dispatched Tirion successfully (fix_dispatch_ok)
 * but never called verify_fix for that key before the cycle ended, leaving
 * the issue stuck "in_progress" forever and getting redispatched - wiping
 * the diff - every subsequent cycle.
 */

test("reconcileStuckIssues leaves fixed/failed/pending issues untouched", async () => {
  const checkpoint = checkpointWith({
    done: { ...inProgressIssue(1), key: "done", status: "fixed" },
    bad: { ...inProgressIssue(1), key: "bad", status: "failed" },
    queued: { ...inProgressIssue(0), key: "queued", status: "pending" },
  });
  const verify = mock.fn(async () => true);

  await reconcileStuckIssues(checkpoint, 3, { verify });

  assert.equal(verify.mock.callCount(), 0);
  assert.equal(checkpoint.issues.done.status, "fixed");
  assert.equal(checkpoint.issues.bad.status, "failed");
  assert.equal(checkpoint.issues.queued.status, "pending");
});

test("reconcileStuckIssues verifies a stuck in_progress issue directly, bypassing the agent", async () => {
  const checkpoint = checkpointWith({ k1: inProgressIssue(1) });
  const verify = mock.fn(async (issue: TrackedIssue) => {
    issue.status = "fixed";
    return true;
  });

  await reconcileStuckIssues(checkpoint, 3, { verify });

  assert.equal(verify.mock.callCount(), 1);
  assert.equal(checkpoint.issues.k1.status, "fixed");
});

test("reconcileStuckIssues requeues as pending (not stuck) when verify leaves it unresolved and attempts remain", async () => {
  const checkpoint = checkpointWith({ k1: inProgressIssue(1) });
  // Simulates verify() throwing (e.g. sonar-scanner network error) without
  // ever setting a terminal status.
  const verify = mock.fn(async () => {
    throw new Error("sonar-scanner timed out after 300000ms");
  });

  await reconcileStuckIssues(checkpoint, 3, { verify });

  assert.equal(checkpoint.issues.k1.status, "pending");
  assert.match(checkpoint.issues.k1.lastError ?? "", /sonar-scanner timed out/);
});

test("reconcileStuckIssues gives up (marks skipped) once attempts reach the limit", async () => {
  const checkpoint = checkpointWith({ k1: inProgressIssue(3) });
  const verify = mock.fn(async () => {
    throw new Error("still stuck");
  });

  await reconcileStuckIssues(checkpoint, 3, { verify });

  assert.equal(checkpoint.issues.k1.status, "skipped");
});
