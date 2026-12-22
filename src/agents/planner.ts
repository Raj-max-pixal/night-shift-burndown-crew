import type { Checkpoint, TrackedIssue } from "../types.js";
import { fetchOpenIssues } from "../lib/sonar.js";
import { mergeDiscoveredIssues, nextPendingIssues } from "../lib/checkpoint.js";
import { log } from "../lib/logger.js";

/**
 * Planner: pulls the live SonarQube backlog, folds newly-seen issues into
 * the checkpoint (without disturbing anything already in flight, and reopening
 * any "fixed" issue SonarQube still reports open), and hands the Fixer the next small batch to work on.
 */
export async function plan(
  checkpoint: Checkpoint,
  batchSize: number,
  deps: { fetchOpenIssues?: typeof fetchOpenIssues } = {}
): Promise<TrackedIssue[]> {
  // Injectable only so tests can stand in for the real SonarQube Cloud
  // call; every real call site leaves this as the default implementation.
  const fetchIssues = deps.fetchOpenIssues ?? fetchOpenIssues;
  checkpoint.cycle += 1;
  const discovered = await fetchIssues(checkpoint.projectKey);
  const before = Object.keys(checkpoint.issues).length;
  const reopened = mergeDiscoveredIssues(checkpoint, discovered);
  const after = Object.keys(checkpoint.issues).length;

  await log("plan", {
    cycle: checkpoint.cycle,
    sonarOpenIssues: discovered.length,
    newlyTracked: after - before,
    reopened: reopened.length,
  });

  return nextPendingIssues(checkpoint, batchSize);
}
