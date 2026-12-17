import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { TrackedIssue } from "../types.js";
import { getQualityGateStatus, runScanner, waitForAnalysis } from "../lib/sonar.js";
import { discardWorkingTreeChanges } from "./fixer.js";
import { log } from "../lib/logger.js";

const exec = promisify(execFile);

/**
 * Verifier: the gate between "Tirion produced a diff" and "that diff is
 * trustworthy by morning". Runs the test suite, re-scans with SonarQube,
 * and only commits if both pass. Anything else gets the working tree reset
 * and the issue marked failed, so a flaky or wrong fix never lands on main.
 */
export async function verify(
  issue: TrackedIssue,
  deps: {
    getQualityGateStatus?: typeof getQualityGateStatus;
    runScanner?: typeof runScanner;
    waitForAnalysis?: typeof waitForAnalysis;
  } = {}
): Promise<boolean> {
  // Injectable only so tests can stand in for real SonarQube Cloud calls;
  // every real call site leaves these as the default, live implementations.
  const checkGate = deps.getQualityGateStatus ?? getQualityGateStatus;
  const scan = deps.runScanner ?? runScanner;
  const wait = deps.waitForAnalysis ?? waitForAnalysis;

  await log("verify_start", { issue: issue.key });
  const testsOk = await runTestsIfPresent();
  if (!testsOk) {
    await log("verify_tests_failed", { issue: issue.key });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = "test suite failed after fix";
    return false;
  }

  await log("verify_scan_start", { issue: issue.key });
  const { ceTaskId } = await scan();
  if (!ceTaskId) {
    await log("verify_scan_no_task", { issue: issue.key });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = "sonar-scanner did not return a background task id";
    return false;
  }

  const taskStatus = await wait(ceTaskId);
  if (taskStatus !== "SUCCESS") {
    await log("verify_scan_task_failed", { issue: issue.key, taskStatus });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = `sonar background task ended as ${taskStatus}`;
    return false;
  }

  const gate = await checkGate();
  if (gate.status !== "OK") {
    await log("verify_gate_failed", { issue: issue.key, gate: gate.status });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = `quality gate status after fix: ${gate.status}`;
    return false;
  }

  const commitSha = await commitFix(issue);
  issue.status = "fixed";
  issue.fixedAt = new Date().toISOString();
  issue.commitSha = commitSha;
  await log("verify_ok", { issue: issue.key, commitSha });
  return true;
}

export async function hasTestScript(): Promise<boolean> {
  try {
    const raw = await readFile("package.json", "utf8");
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    return Boolean(pkg.scripts?.test);
  } catch {
    return false;
  }
}

/** Checking package.json directly, instead of pattern-matching npm's stderr
 * for "no test script", is deliberate: `--silent` suppresses that exact
 * text, which silently turned "nothing to test" into "test suite failed"
 * for every single issue - a real bug caught by seeing every verification
 * fail in a real CI run, not a hypothetical. */
export async function runTestsIfPresent(): Promise<boolean> {
  if (!(await hasTestScript())) return true;
  try {
    await exec("npm", ["test"]);
    return true;
  } catch {
    return false;
  }
}

export async function commitFix(issue: TrackedIssue): Promise<string> {
  await exec("git", ["add", "-A"]);
  await exec("git", [
    "commit",
    "-m",
    `fix(sonar): resolve ${issue.rule} in ${issue.component} [${issue.key}]`,
  ]);
  const { stdout } = await exec("git", ["rev-parse", "HEAD"]);
  // Push immediately so a fix already survives even if this run gets killed
  // right after - not just committed locally. Non-fatal if it fails (e.g. a
  // transient network blip): the commit is already safe on disk, and the
  // next successful push (this fix's or a later one) carries it along.
  try {
    await exec("git", ["push"]);
  } catch (err) {
    await log("push_failed", { issue: issue.key, error: (err as Error).message });
  }
  return stdout.trim();
}
