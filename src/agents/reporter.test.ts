import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { Checkpoint } from "../types.js";
import { generateMorningReport } from "./reporter.js";
import { makeTempDir, cleanupTempDir, withCwd } from "../testing/fixtures.js";

const TEMPLATE_SOURCE = await readFile(new URL("../../templates/morning-report.md", import.meta.url), "utf8");

function withTemplate(dir: string): void {
  mkdirSync(join(dir, "templates"), { recursive: true });
  writeFileSync(join(dir, "templates", "morning-report.md"), TEMPLATE_SOURCE);
}

function checkpointWith(issues: Checkpoint["issues"]): Checkpoint {
  return { projectKey: "proj-x", cycle: 4, issues, updatedAt: "x", startedAt: "2026-01-01T00:00:00.000Z" };
}

function okGate() {
  return { getQualityGateStatus: mock.fn(async () => ({ status: "OK" as const, raw: {} })) };
}

test("generateMorningReport fills in every placeholder and writes a dated report file", async () => {
  const dir = makeTempDir();
  try {
    withTemplate(dir);
    await withCwd(dir, async () => {
      const checkpoint = checkpointWith({
        fixed1: {
          key: "fixed1",
          rule: "typescript:S1",
          severity: "MINOR",
          component: "proj:src/a.ts",
          message: "m",
          status: "fixed",
          attempts: 1,
          commitSha: "abcdef1234567890",
        },
        failed1: {
          key: "failed1",
          rule: "typescript:S2",
          severity: "MAJOR",
          component: "proj:src/b.ts",
          message: "m",
          status: "failed",
          attempts: 1,
          lastError: "test suite failed after fix",
        },
        pending1: {
          key: "pending1",
          rule: "typescript:S3",
          severity: "MINOR",
          component: "proj:src/c.ts",
          message: "m",
          status: "pending",
          attempts: 0,
        },
      });

      const path = await generateMorningReport(checkpoint, okGate());
      const written = readFileSync(path, "utf8");

      assert.match(written, /Covers project `proj-x`/);
      assert.match(written, /across 4 planning cycles/);
      assert.match(written, /Fixed: \*\*1\*\*/);
      assert.match(written, /Failed \(left alone, not force-committed\): \*\*1\*\*/);
      assert.match(written, /Still pending: \*\*1\*\*/);
      assert.match(written, /Quality gate on `main` right now: \*\*OK\*\*/);
      assert.match(written, /fixed1.*fixed in commit `abcdef12`/);
      assert.match(written, /failed1.*test suite failed after fix/);
      assert.match(written, /pending1.*not attempted yet/);
      assert.doesNotMatch(written, /\{\{.*\}\}/, "every template placeholder must be substituted");

      const reportFiles = readdirSync("reports");
      assert.equal(reportFiles.length, 1);
      assert.match(reportFiles[0], /^morning-report-\d{4}-\d{2}-\d{2}\.md$/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("generateMorningReport lists skipped issues separately from failed, and mentions them in the confidence note", async () => {
  const dir = makeTempDir();
  try {
    withTemplate(dir);
    await withCwd(dir, async () => {
      const checkpoint = checkpointWith({
        givenUp: {
          key: "givenUp",
          rule: "typescript:S9",
          severity: "MAJOR",
          component: "proj:src/d.ts",
          message: "m",
          status: "skipped",
          attempts: 3,
          lastError: "sonar-scanner timed out after 300000ms",
        },
      });

      const path = await generateMorningReport(checkpoint, okGate());
      const written = readFileSync(path, "utf8");

      assert.match(written, /Given up on \(exceeded retry limit\): \*\*1\*\*/);
      assert.match(written, /givenUp.*sonar-scanner timed out after 300000ms/);
      assert.match(written, /1 issue\(s\) were given up on after repeated attempts/);
      assert.doesNotMatch(written, /\{\{.*\}\}/, "every template placeholder must be substituted");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("generateMorningReport prints '_None._' for empty sections and a clean-run confidence note", async () => {
  const dir = makeTempDir();
  try {
    withTemplate(dir);
    await withCwd(dir, async () => {
      const path = await generateMorningReport(checkpointWith({}), okGate());
      const written = readFileSync(path, "utf8");

      assert.match(written, /## What actually got fixed\s+_None\._/);
      assert.match(written, /Everything attempted this run landed clean/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("generateMorningReport reports an honest 'could not be checked' gate status if Sonar can't be reached", async () => {
  const deps = {
    getQualityGateStatus: mock.fn(async () => {
      throw new Error("SONAR_TOKEN is not set");
    }),
  };
  const dir = makeTempDir();
  try {
    withTemplate(dir);
    await withCwd(dir, async () => {
      const path = await generateMorningReport(checkpointWith({}), deps);
      const written = readFileSync(path, "utf8");
      assert.match(written, /could not be checked \(is SONAR_TOKEN set\?\)/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
