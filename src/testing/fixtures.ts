import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** Test-only helpers shared across src/**\/*.test.ts. Kept out of
 * sonar.sources (see sonar.test.inclusions) since it has no behavior of its
 * own to cover - it only sets up/tears down fixtures for tests that do. */

export function makeTempDir(prefix = "nsbc-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanupTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

/** Runs fn with process.cwd() set to dir, always restoring it afterward -
 * every module under test here resolves its paths (state/, logs/, reports/,
 * package.json, templates/) relative to process.cwd(), never absolutely. */
export async function withCwd<T>(dir: string, fn: () => Promise<T> | T): Promise<T> {
  const original = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(original);
  }
}

export async function initGitRepo(dir: string): Promise<void> {
  await exec("git", ["init", "-q"], { cwd: dir });
  await exec("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  await exec("git", ["config", "user.name", "Test Runner"], { cwd: dir });
  // Deterministic across machines: without this, a global core.autocrlf=true
  // (common on Windows) rewrites every LF fixture file to CRLF on checkout.
  await exec("git", ["config", "core.autocrlf", "false"], { cwd: dir });
}

export async function gitCommitAll(dir: string, message: string): Promise<void> {
  await exec("git", ["add", "-A"], { cwd: dir });
  await exec("git", ["commit", "-q", "-m", message], { cwd: dir });
}

export async function readGitHead(dir: string): Promise<string> {
  const { stdout } = await exec("git", ["rev-parse", "HEAD"], { cwd: dir });
  return stdout.trim();
}
