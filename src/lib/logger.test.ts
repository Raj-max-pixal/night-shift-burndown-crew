import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { log, heartbeat } from "./logger.js";
import { makeTempDir, cleanupTempDir, withCwd } from "../testing/fixtures.js";

test("log appends one JSON line per call, with ts/pid/event always present", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      await log("boot", { projectKey: "p" });
      await log("cycle_done", { fixed: 2 });

      const contents = await readFile("logs/run.log", "utf8");
      const lines = contents.trim().split("\n").map((l) => JSON.parse(l));

      assert.equal(lines.length, 2);
      assert.equal(lines[0].event, "boot");
      assert.equal(lines[0].projectKey, "p");
      assert.equal(lines[1].event, "cycle_done");
      assert.equal(lines[1].fixed, 2);
      for (const line of lines) {
        assert.equal(typeof line.pid, "number");
        assert.doesNotThrow(() => new Date(line.ts).toISOString());
      }
    });
  } finally {
    cleanupTempDir(dir);
  }
});

test("heartbeat logs a 'heartbeat' event carrying the checkpoint summary", async () => {
  const dir = makeTempDir();
  try {
    await withCwd(dir, async () => {
      await heartbeat({ total: 5, fixed: 1, failed: 0, skipped: 0, pending: 4 });

      const contents = await readFile("logs/run.log", "utf8");
      const line = JSON.parse(contents.trim());
      assert.equal(line.event, "heartbeat");
      assert.equal(line.total, 5);
      assert.equal(line.pending, 4);
    });
  } finally {
    cleanupTempDir(dir);
  }
});
