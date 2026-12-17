import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TrackedIssue } from "../types.js";
import { makeTempDir, cleanupTempDir, withCwd, initGitRepo, gitCommitAll, readGitHead } from "../testing/fixtures.js";

const getQualityGateStatus = mock.fn(async () => ({ status: "OK" as const, raw: {} }));
const runScanner = mock.fn(async () => ({ ceTaskId: "task-1" }));
const waitForAnalysis = mock.fn(async () => "SUCCESS" as const);

mock.module("../lib/sonar.js", {
  exports: { getQualityGateStatus, runScanner, waitForAnalysis },
});

const { verify, hasTestScript, runTestsIfPresent, commitFix } = await import("./verifier.js");

function issue(overrides: Partial<TrackedIssue> = {}): TrackedIssue {
  return {
    key: "k1",
    rule: "typescript:S123",
    severity: "MAJOR",
    component: "proj:src/foo.ts",
    message: "bad thing",
    status: "in_progress",
    attempts: 1,
    ...overrides,
  };
}

async function gitRepoFixture(packageJson?: Record<string, unknown>): Promise<string> {
  const dir = makeTempDir();
  await initGitRepo(dir);
  if (packageJson) {
    writeFileSync(join(dir, "package.json"), JSON.stringify(packageJson, null, 2));
  }
  writeFileSync(join(dir, "committed.txt"), "v1\n");
  await gitCommitAll(dir, "initial");
  return dir;
}

test("hasTestScript is true only when package.json defines a test script", async () => {
  const withScript = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(0)\"" } });
  const withoutScript = await gitRepoFixture({ name: "x" });
  const noPackageJson = await makeTempDir();
  try {
    await withCwd(withScript, async () => assert.equal(await hasTestScript(), true));
    await withCwd(withoutScript, async () => assert.equal(await hasTestScript(), false));
    await withCwd(noPackageJson, async () => assert.equal(await hasTestScript(), false));
  } finally {
    cleanupTempDir(withScript);
    cleanupTempDir(withoutScript);
    cleanupTempDir(noPackageJson);
  }
});

test("runTestsIfPresent returns true without running anything when there is no test script", async () => {
  const dir = await gitRepoFixture({ name: "x" });
  try {
    await withCwd(dir, async () => assert.equal(await runTestsIfPresent(), true));
  } finally {
    cleanupTempDir(dir);
  }
});

// execFile("npm", ...) without a shell can't resolve npm's .cmd shim on
// Windows - a platform quirk of spawning npm itself, unrelated to what
// these tests check, and irrelevant on the Linux CI runner the real
// overnight crew actually runs on.
const npmSpawnPosixOnly = {
  skip: process.platform === "win32" ? "execFile(\"npm\") needs a shell to resolve npm.cmd on Windows" : false,
};

test("runTestsIfPresent reflects the real exit code of `npm test`", npmSpawnPosixOnly, async () => {
  const passing = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(0)\"" } });
  const failing = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(1)\"" } });
  try {
    await withCwd(passing, async () => assert.equal(await runTestsIfPresent(), true));
    await withCwd(failing, async () => assert.equal(await runTestsIfPresent(), false));
  } finally {
    cleanupTempDir(passing);
    cleanupTempDir(failing);
  }
});

test("commitFix commits the working tree and returns the new commit's full sha", async () => {
  const dir = await gitRepoFixture({ name: "x" });
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "fixed.txt"), "the fix\n");
      const sha = await commitFix(issue({ key: "AaBb", rule: "typescript:S999", component: "proj:src/fixed.ts" }));

      assert.match(sha, /^[0-9a-f]{40}$/);
      assert.equal(sha, await readGitHead(dir));
      assert.equal(readFileSync(join(dir, "fixed.txt"), "utf8"), "the fix\n");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("verify() lands the fix when tests pass, the scan succeeds, and the gate is OK", npmSpawnPosixOnly, async () => {
  getQualityGateStatus.mock.resetCalls();
  runScanner.mock.resetCalls();
  waitForAnalysis.mock.resetCalls();
  const dir = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(0)\"" } });
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "fixed.txt"), "the fix\n");
      const theIssue = issue();
      const landed = await verify(theIssue);

      assert.equal(landed, true);
      assert.equal(theIssue.status, "fixed");
      assert.ok(theIssue.commitSha);
      assert.ok(theIssue.fixedAt);
      assert.equal(runScanner.mock.callCount(), 1);
      assert.equal(waitForAnalysis.mock.callCount(), 1);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("verify() rejects and resets the tree when the test suite fails after the fix", async () => {
  const dir = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(1)\"" } });
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "broken.txt"), "oops\n");
      const theIssue = issue();
      const landed = await verify(theIssue);

      assert.equal(landed, false);
      assert.equal(theIssue.status, "failed");
      assert.equal(theIssue.lastError, "test suite failed after fix");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("verify() rejects when the quality gate is not OK after the fix, even if tests and scan pass", npmSpawnPosixOnly, async () => {
  getQualityGateStatus.mock.mockImplementationOnce(async () => ({ status: "ERROR" as const, raw: {} }));
  const dir = await gitRepoFixture({ scripts: { test: "node -e \"process.exit(0)\"" } });
  try {
    await withCwd(dir, async () => {
      writeFileSync(join(dir, "fixed.txt"), "the fix\n");
      const theIssue = issue();
      const landed = await verify(theIssue);

      assert.equal(landed, false);
      assert.equal(theIssue.status, "failed");
      assert.match(theIssue.lastError ?? "", /quality gate status after fix: ERROR/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
