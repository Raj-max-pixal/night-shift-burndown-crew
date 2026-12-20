import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { TrackedIssue } from "../types.js";
import { fix, discardWorkingTreeChanges } from "./fixer.js";
import { makeTempDir, cleanupTempDir, withCwd, initGitRepo, gitCommitAll } from "../testing/fixtures.js";

function issue(overrides: Partial<TrackedIssue> = {}): TrackedIssue {
  return {
    key: "k1",
    rule: "typescript:S123",
    severity: "MAJOR",
    component: "proj:src/foo.ts",
    message: "bad thing",
    status: "pending",
    attempts: 0,
    ...overrides,
  };
}

async function gitRepoFixture(): Promise<string> {
  const dir = makeTempDir();
  await initGitRepo(dir);
  writeFileSync(join(dir, "committed.txt"), "v1\n");
  await gitCommitAll(dir, "initial");
  return dir;
}

test("discardWorkingTreeChanges resets tracked edits and removes untracked files", async () => {
  const dir = await gitRepoFixture();
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "committed.txt"), "dirty edit\n");
      writeFileSync(join(dir, "untracked.txt"), "oops\n");

      await discardWorkingTreeChanges();

      assert.equal(readFileSync(join(dir, "committed.txt"), "utf8"), "v1\n");
      assert.equal(existsSync(join(dir, "untracked.txt")), false);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("fix() discards any leftover dirty tree before dispatching, then reports ok on success", async () => {
  const dir = await gitRepoFixture();
  // The dispatch mock stands in for Tirion actually editing a file - a real
  // dispatch that reports ok:true but touches nothing is covered below.
  const dispatch = mock.fn(async () => {
    writeFileSync(join(dir, "committed.txt"), "fixed by tirion\n");
    return { ok: true, stdout: "", stderr: "" };
  });
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "untracked.txt"), "leftover from a previous half-finished fix\n");

      const theIssue = issue();
      const ok = await fix(theIssue, { dispatch });

      assert.equal(ok, true);
      assert.equal(theIssue.status, "in_progress");
      assert.equal(theIssue.attempts, 1);
      assert.equal(dispatch.mock.callCount(), 1);
      assert.equal(existsSync(join(dir, "untracked.txt")), false, "leftover dirty tree must be discarded first");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("fix() fails the issue when Tirion reports ok but leaves no actual code change", async () => {
  // Real failure mode from a live run: Tirion exits 0 without touching any
  // file. Nothing downstream (tests, a fresh scan, the quality gate) can
  // tell that apart from a genuine fix, so it must be caught right here.
  const dispatch = mock.fn(async () => ({ ok: true, stdout: "", stderr: "" }));
  const dir = await gitRepoFixture();
  try {
    await withCwd(dir, async () => {
      const theIssue = issue();
      const ok = await fix(theIssue, { dispatch });

      assert.equal(ok, false);
      assert.equal(theIssue.status, "failed");
      assert.match(theIssue.lastError ?? "", /no code change to commit/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("fix() marks the issue failed and resets the tree when Tirion reports failure", async () => {
  const dispatch = mock.fn(async () => ({ ok: false, stdout: "", stderr: "tirion blew up" }));
  const dir = await gitRepoFixture();
  try {
    await withCwd(dir, async () => {
      const theIssue = issue();
      const ok = await fix(theIssue, { dispatch });

      assert.equal(ok, false);
      assert.equal(theIssue.status, "failed");
      assert.match(theIssue.lastError ?? "", /tirion blew up/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
