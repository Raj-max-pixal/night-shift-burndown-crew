import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TrackedIssue } from "../types.js";
import { makeTempDir, cleanupTempDir } from "../testing/fixtures.js";

process.env.TIRION_TIMEOUT_SECONDS = "7";

const tirion = await import("./tirion.js");

function issue(overrides: Partial<TrackedIssue> = {}): TrackedIssue {
  return {
    key: "k",
    rule: "typescript:S123",
    severity: "MAJOR",
    component: "proj:src/foo.ts",
    message: "do not do that",
    status: "pending",
    attempts: 0,
    ...overrides,
  };
}

test("buildPrompt includes the rule, severity, file and message", () => {
  const prompt = tirion.buildPrompt(issue({ line: 42 }));
  assert.match(prompt, /Rule: typescript:S123/);
  assert.match(prompt, /Severity: MAJOR/);
  assert.match(prompt, /File: proj:src\/foo\.ts:42/);
  assert.match(prompt, /Sonar message: do not do that/);
});

test("buildPrompt omits the line suffix when the issue has no line", () => {
  const prompt = tirion.buildPrompt(issue({ line: undefined }));
  assert.match(prompt, /File: proj:src\/foo\.ts\n/);
});

test("buildArgs wires the required non-interactive flags and the timeout env var", () => {
  const args = tirion.buildArgs(issue(), "/some/dir");
  assert.deepEqual(
    args.slice(0, 8),
    ["--cd", "/some/dir", "--prompt-permission-mode", "fail-on-ask", "--format", "result-json", "--timeout", "7"]
  );
  assert.equal(args[8], "--prompt");
  assert.match(args[9], /Rule: typescript:S123/);
});

test("parseResultJson extracts outcome and final_text from valid JSON", () => {
  const parsed = tirion.parseResultJson(JSON.stringify({ outcome: "completed", final_text: "done" }));
  assert.deepEqual(parsed, { outcome: "completed", finalText: "done" });
});

test("parseResultJson returns {} for unparseable stdout instead of throwing", () => {
  assert.deepEqual(tirion.parseResultJson("not json at all"), {});
});

const posixOnly = { skip: process.platform === "win32" ? "spawn of a shebang script needs POSIX" : false };

test("dispatchToTirion resolves ok:true and parses result-json on a clean exit", posixOnly, async () => {
  const dir = makeTempDir();
  try {
    const fakeTirion = join(dir, "fake-tirion.sh");
    writeFileSync(fakeTirion, '#!/bin/sh\necho \'{"outcome":"completed","final_text":"fixed it"}\'\nexit 0\n');
    chmodSync(fakeTirion, 0o755);
    process.env.TIRION_CMD = fakeTirion;
    const freshTirion = await import(`./tirion.js?cmd=${encodeURIComponent(fakeTirion)}`);

    const result = await freshTirion.dispatchToTirion(issue(), dir);
    assert.equal(result.ok, true);
    assert.equal(result.outcome, "completed");
    assert.equal(result.finalText, "fixed it");
  } finally {
    cleanupTempDir(dir);
  }
});

test("dispatchToTirion resolves ok:false when the process exits non-zero", posixOnly, async () => {
  const dir = makeTempDir();
  try {
    const fakeTirion = join(dir, "fake-tirion-fail.sh");
    writeFileSync(fakeTirion, "#!/bin/sh\necho 'boom' 1>&2\nexit 2\n");
    chmodSync(fakeTirion, 0o755);
    process.env.TIRION_CMD = fakeTirion;
    const freshTirion = await import(`./tirion.js?cmd=${encodeURIComponent(fakeTirion)}`);

    const result = await freshTirion.dispatchToTirion(issue(), dir);
    assert.equal(result.ok, false);
    assert.match(result.stderr, /boom/);
  } finally {
    cleanupTempDir(dir);
  }
});
