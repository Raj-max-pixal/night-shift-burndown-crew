import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TrackedIssue } from "../types.js";
import { dispatchToTirion } from "../lib/tirion.js";
import { log } from "../lib/logger.js";

const exec = promisify(execFile);

/**
 * Fixer: hands exactly one issue to Tirion. Does NOT commit - that only
 * happens after verifier.ts confirms the fix is good. If Tirion fails or
 * times out, the working tree is reset so the next cycle starts clean
 * instead of inheriting a half-finished edit.
 */
export async function fix(
  issue: TrackedIssue,
  deps: { dispatch?: typeof dispatchToTirion } = {}
): Promise<boolean> {
  // Injectable only so tests can stand in for the real Tirion process
  // without spawning one; every real call site leaves this as the default.
  const dispatch = deps.dispatch ?? dispatchToTirion;

  // Guards against a real failure mode seen in testing: if a previous
  // issue's fix was dispatched but the Verifier agent never got called for
  // it (small local models don't reliably loop over every tool call), its
  // uncommitted edit would otherwise still be sitting in the working tree
  // and silently mix into this issue's diff. Every fix starts from a clean
  // tree - verify() is still the only thing that ever commits.
  await discardWorkingTreeChanges();

  issue.status = "in_progress";
  issue.attempts += 1;

  await log("fix_start", { issue: issue.key, rule: issue.rule, attempt: issue.attempts });

  const result = await dispatch(issue);

  if (!result.ok) {
    await log("fix_dispatch_failed", { issue: issue.key, stderr: result.stderr.slice(0, 2000) });
    await discardWorkingTreeChanges();
    issue.status = "failed";
    issue.lastError = result.stderr.slice(0, 500) || "Tirion exited non-zero";
    return false;
  }

  // A real failure mode seen in a live run: Tirion exits 0 (ok: true)
  // without touching any file - e.g. it decided no change was needed, or
  // gave up quietly. Nothing downstream (tests, a fresh Sonar scan, the
  // quality gate) can tell that apart from a genuine fix, because nothing
  // changed to make any of them fail - so verify() would otherwise commit
  // a no-op and mark the issue "fixed" while the real Sonar issue is still
  // open. Catch it here, before paying for a full test+scan cycle on it.
  if (!(await hasUncommittedChanges())) {
    await log("fix_no_diff", { issue: issue.key });
    issue.status = "failed";
    issue.lastError = "Tirion reported success but left no code change to commit";
    return false;
  }

  await log("fix_dispatch_ok", { issue: issue.key });
  return true;
}

async function hasUncommittedChanges(): Promise<boolean> {
  // Excludes the crew's own generated output (logs/state/reports, and
  // sonar-scanner's cache) - without this, log()'s own write during this
  // very call would itself look like "Tirion changed something" on a repo
  // that doesn't gitignore those paths (a real gap found and fixed
  // separately, but this check should hold regardless of .gitignore).
  const { stdout } = await exec("git", [
    "status",
    "--porcelain",
    "--",
    ".",
    ":(exclude)logs",
    ":(exclude)state",
    ":(exclude)reports",
    ":(exclude).scannerwork",
  ]);
  return stdout.trim().length > 0;
}

export async function discardWorkingTreeChanges(): Promise<void> {
  try {
    await exec("git", ["checkout", "--", "."]);
    await exec("git", ["clean", "-fd"]);
  } catch (err) {
    await log("discard_failed", { error: (err as Error).message });
  }
}
