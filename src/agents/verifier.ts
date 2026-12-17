import { execFile } from "node:child_process";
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
export async function verify(issue: TrackedIssue): Promise<boolean> {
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
  const { ceTaskId } = await runScanner();
  if (!ceTaskId) {
    await log("verify_scan_no_task", { issue: issue.key });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = "sonar-scanner did not return a background task id";
    return false;
  }

  const taskStatus = await waitForAnalysis(ceTaskId);
  if (taskStatus !== "SUCCESS") {
    await log("verify_scan_task_failed", { issue: issue.key, taskStatus });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = `sonar background task ended as ${taskStatus}`;
    return false;
  }

  const gate = await getQualityGateStatus();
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

async function runTestsIfPresent(): Promise<boolean> {
  try {
    await exec("npm", ["test", "--silent"]);
    return true;
  } catch (err) {
    const message = (err as { stderr?: string }).stderr ?? "";
    // No "test" script at all is not a failure - just nothing to run.
    if (message.includes("Missing script")) return true;
    return false;
  }
}

async function commitFix(issue: TrackedIssue): Promise<string> {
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
