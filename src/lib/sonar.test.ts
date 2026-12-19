import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir, cleanupTempDir, withCwd } from "../testing/fixtures.js";

// Module-level env vars (HOST/TOKEN/PROJECT_KEY/SONAR_SCANNER_CMD) are read
// once at import time, so they must be set before the very first import.
process.env.SONAR_TOKEN = "test-token";
process.env.SONAR_HOST_URL = "https://sonar.example.invalid";
process.env.SONAR_PROJECT_KEY = "test-project";

const sonar = await import("./sonar.js");

function withMockedFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = impl as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
}

test("fetchOpenIssues maps the Sonar API shape down to SonarIssue[]", async () => {
  await withMockedFetch(
    (async (url: string | URL) => {
      assert.match(String(url), /\/api\/issues\/search/);
      assert.match(String(url), /componentKeys=test-project/);
      return new Response(
        JSON.stringify({
          issues: [
            { key: "k1", rule: "typescript:S1", severity: "MAJOR", component: "c1", line: 10, message: "m1" },
            { key: "k2", rule: "typescript:S2", severity: "MINOR", component: "c2", message: "m2" },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch,
    async () => {
      const issues = await sonar.fetchOpenIssues("test-project");
      assert.equal(issues.length, 2);
      assert.deepEqual(issues[0], { key: "k1", rule: "typescript:S1", severity: "MAJOR", component: "c1", line: 10, message: "m1" });
      assert.equal(issues[1].line, undefined);
    }
  );
});

test("fetchOpenIssues walks every page instead of stopping at the first 100", async () => {
  const pagesRequested: string[] = [];
  await withMockedFetch(
    (async (url: string | URL) => {
      const u = new URL(String(url));
      const p = Number(u.searchParams.get("p"));
      pagesRequested.push(`${p}:${u.searchParams.get("ps")}`);
      // 3 pages of 2 issues each = 5 total on the last page.
      const count = p < 3 ? 2 : 1;
      const issues = Array.from({ length: count }, (_, n) => ({
        key: `k${p}-${n}`,
        rule: "typescript:S1",
        severity: "MINOR",
        component: "c",
        message: "m",
      }));
      return new Response(
        JSON.stringify({ issues, paging: { total: 5, pageIndex: p, pageSize: 500 } }),
        { status: 200 }
      );
    }) as unknown as typeof fetch,
    async () => {
      const issues = await sonar.fetchOpenIssues("test-project");
      assert.equal(issues.length, 5);
      assert.deepEqual(pagesRequested, ["1:500", "2:500", "3:500"]);
    }
  );
});

test("fetchOpenIssues throws with the status and body when the API call fails", async () => {
  await withMockedFetch(
    (async () => new Response("server exploded", { status: 500 })) as unknown as typeof fetch,
    async () => {
      await assert.rejects(() => sonar.fetchOpenIssues("test-project"), /500/);
    }
  );
});

test("getQualityGateStatus extracts the status from projectStatus", async () => {
  await withMockedFetch(
    (async (url: string | URL) => {
      assert.match(String(url), /\/api\/qualitygates\/project_status/);
      return new Response(JSON.stringify({ projectStatus: { status: "OK" } }), { status: 200 });
    }) as unknown as typeof fetch,
    async () => {
      const result = await sonar.getQualityGateStatus("test-project");
      assert.equal(result.status, "OK");
    }
  );
});

test("waitForAnalysis returns immediately once the task reaches a terminal status", async () => {
  await withMockedFetch(
    (async () => new Response(JSON.stringify({ task: { status: "SUCCESS" } }), { status: 200 })) as unknown as typeof fetch,
    async () => {
      const status = await sonar.waitForAnalysis("task-1", { timeoutMs: 5000, intervalMs: 10 });
      assert.equal(status, "SUCCESS");
    }
  );
});

test("waitForAnalysis gives up and returns TIMEOUT if the task never finishes", async () => {
  await withMockedFetch(
    (async () => new Response(JSON.stringify({ task: { status: "PENDING" } }), { status: 200 })) as unknown as typeof fetch,
    async () => {
      const status = await sonar.waitForAnalysis("task-1", { timeoutMs: 30, intervalMs: 10 });
      assert.equal(status, "TIMEOUT");
    }
  );
});

// spawn()ing a fake scanner binary via a shebang script only works on POSIX
// without a shell - skipped on Windows, covered by the Linux CI runner.
const posixOnly = { skip: process.platform === "win32" ? "spawn of a shebang script needs POSIX" : false };

test("runScanner resolves the ceTaskId written to .scannerwork/report-task.txt", posixOnly, async () => {
  const dir = makeTempDir();
  try {
    const scannerPath = join(dir, "fake-scanner.sh");
    writeFileSync(
      scannerPath,
      "#!/bin/sh\nmkdir -p .scannerwork\necho \"ceTaskId=FAKE-TASK-123\" > .scannerwork/report-task.txt\nexit 0\n"
    );
    chmodSync(scannerPath, 0o755);

    await withCwd(dir, async () => {
      const result = await sonar.runScanner("test-project", scannerPath);
      assert.equal(result.ceTaskId, "FAKE-TASK-123");
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("runScanner rejects when the scanner process exits non-zero", posixOnly, async () => {
  const dir = makeTempDir();
  try {
    const scannerPath = join(dir, "fake-scanner-fail.sh");
    writeFileSync(scannerPath, "#!/bin/sh\nexit 1\n");
    chmodSync(scannerPath, 0o755);

    await withCwd(dir, async () => {
      await assert.rejects(() => sonar.runScanner("test-project", scannerPath), /exited with code 1/);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
