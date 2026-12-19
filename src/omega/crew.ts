/**
 * Omega wiring, written against the real installed type declarations of
 * @future-agi/omega-core@1.4.2 / @future-agi/omega-sdk@1.4.2 (checked under
 * node_modules after `npm install` - these are not guessed signatures).
 *
 * Four Omega agents - planner, fixer, verifier, reporter - each get exactly
 * one tool wrapping the real logic in src/agents/*.ts and src/lib/*.ts.
 * `defineCrew` runs them as an ordered pipeline (`Crew.kickoff`), with each
 * later task receiving earlier tasks' JSON output via `context`. Omega owns
 * *that* agents decide how to use their tool and what to hand the next
 * agent; our own code still owns every invariant that must never depend on
 * an LLM getting it right - checkpointing, "never commit an unverified
 * fix", and "never redo a finished issue" all live in src/lib/checkpoint.ts
 * and src/agents/verifier.ts, not here.
 */
import { agent, createOmega, tool } from "@future-agi/omega-sdk";
import { defineCrew, createProviderFromModel } from "@future-agi/omega-core";
import type { Checkpoint, CycleResult, TrackedIssue } from "../types.js";
import { plan } from "../agents/planner.js";
import { fix } from "../agents/fixer.js";
import { verify } from "../agents/verifier.js";
import { generateMorningReport } from "../agents/reporter.js";
import { saveCheckpoint } from "../lib/checkpoint.js";
import { log } from "../lib/logger.js";

const MAX_ATTEMPTS_PER_ISSUE = Number(process.env.MAX_ATTEMPTS_PER_ISSUE ?? 3);

// Free-by-default: a local Ollama model, matching the hackathon's "use a
// free local model" option. Must be a tool-calling-capable model - phi3 and
// some other small Ollama models return a 400 ("does not support tools"),
// confirmed against a real local run; llama3.2 does. Override MODEL_SPEC
// (e.g. "anthropic:claude-sonnet-4-6", "openai:gpt-4o-mini") and set that
// vendor's own API key env var to use a paid provider instead -
// createProviderFromModel reads it for you.
const MODEL_SPEC = process.env.MODEL_SPEC ?? "ollama:llama3.2";

function buildCrewForCycle(checkpoint: Checkpoint, batchSize: number) {
  const model = createProviderFromModel(MODEL_SPEC);

  const getNextBatch = tool({
    name: "get_next_batch",
    description:
      "Pulls open SonarQube Cloud issues, folds newly-seen ones into the checkpoint, and returns " +
      "this cycle's batch of issues to work on (already-fixed or already-failed issues are excluded).",
    execute: async () => {
      const batch = await plan(checkpoint, batchSize);
      return batch.map((i) => ({ key: i.key, rule: i.rule, component: i.component, severity: i.severity }));
    },
  });

  // Batch tools: the LLM makes ONE tool call per stage and the loop over
  // issues runs in plain code. Previously the model was asked to make one
  // call per issue, which on a small local model meant many extra
  // round-trips per cycle and skipped items (see the reconcile sweep).
  // Each issue still gets its own checkpoint write, inside fix()/verify().
  const dispatchFixes = tool({
    name: "dispatch_fixes",
    description:
      "Hands every SonarQube issue in the given keys to Tirion, one at a time, for a minimal patch. " +
      "Does not commit anything.",
    inputSchema: { issueKeys: "string[]" },
    execute: async ({ issueKeys }: { issueKeys: string[] }) => {
      const results: { issueKey: string; ok: boolean; reason: string }[] = [];
      for (const issueKey of issueKeys) {
        const issue = checkpoint.issues[issueKey];
        if (!issue) {
          results.push({ issueKey, ok: false, reason: "unknown issue key" });
          continue;
        }
        const ok = await fix(issue);
        await saveCheckpoint(checkpoint);
        results.push({ issueKey, ok, reason: "" });
      }
      return results;
    },
  });

  const verifyFixes = tool({
    name: "verify_fixes",
    description:
      "Runs tests and a fresh SonarQube scan for every issue key given, one at a time, and only commits " +
      "each fix if both pass.",
    inputSchema: { issueKeys: "string[]" },
    execute: async ({ issueKeys }: { issueKeys: string[] }) => {
      const results: { issueKey: string; ok: boolean; status: string }[] = [];
      for (const issueKey of issueKeys) {
        const issue = checkpoint.issues[issueKey];
        if (!issue) {
          results.push({ issueKey, ok: false, status: "failed" });
          continue;
        }
        const landed = await verify(issue);
        await saveCheckpoint(checkpoint);
        results.push({ issueKey, ok: landed, status: issue.status });
      }
      return results;
    },
  });

  const writeReport = tool({
    name: "write_report",
    description: "Writes the Morning Report for the project's current checkpoint state.",
    execute: async () => {
      const path = await generateMorningReport(checkpoint);
      return { path };
    },
  });

  const plannerAgent = agent({
    id: "planner",
    name: "Planner",
    model: MODEL_SPEC,
    instructions:
      "Call get_next_batch exactly once. Return its result unchanged as your final answer, as a JSON array.",
    tools: [getNextBatch],
  });

  const fixerAgent = agent({
    id: "fixer",
    name: "Fixer",
    model: MODEL_SPEC,
    instructions:
      "You receive a JSON array of issues, each with a `key`. Call dispatch_fixes exactly once, passing " +
      "the array of all those keys in the order given. Then return the keys as a JSON array of strings.",
    tools: [dispatchFixes],
  });

  const verifierAgent = agent({
    id: "verifier",
    name: "Verifier",
    model: MODEL_SPEC,
    instructions:
      "You receive a JSON array of issue keys. Call verify_fixes exactly once, passing all of those keys " +
      "in the order given. Return the tool's result unchanged as a JSON array of { issueKey, ok, status }.",
    tools: [verifyFixes],
  });

  const reporterAgent = agent({
    id: "reporter",
    name: "Reporter",
    model: MODEL_SPEC,
    instructions: "Call write_report exactly once and return the path it wrote to.",
    tools: [writeReport],
  });

  const app = createOmega({
    providers: [model],
    agents: [plannerAgent, fixerAgent, verifierAgent, reporterAgent],
  });

  const crew = defineCrew({
    app,
    tasks: [
      {
        id: "plan",
        agent: "planner",
        description: "Fetch this cycle's batch of SonarQube issues to work on.",
        expectedOutput: "A JSON array of issues, each with at least a `key` field.",
      },
      {
        id: "fix",
        agent: "fixer",
        description: "Dispatch every issue from the plan task to Tirion, one at a time.",
        expectedOutput: "A JSON array of the issue keys that were dispatched.",
        context: ["plan"],
      },
      {
        id: "verify",
        agent: "verifier",
        description: "Verify and, if safe, land every issue the fix task dispatched.",
        expectedOutput: "A JSON array of { issueKey, ok, status } results.",
        context: ["fix"],
      },
      {
        id: "report",
        agent: "reporter",
        description: "Write the Morning Report once this cycle's verification is done.",
        expectedOutput: "The file path the report was written to.",
        context: ["verify"],
      },
    ],
  });

  return crew;
}

/**
 * Guards against a real failure mode seen in a 5+ hour live run: the
 * Verifier agent is itself an LLM deciding whether to call verify_fix for
 * every key the Fixer dispatched, and small local models don't reliably
 * loop over every tool call (same caveat fixer.ts already documents for the
 * Fixer/Verifier handoff). An issue the Fixer successfully dispatched but
 * the Verifier never got around to verifying is left stuck at "in_progress"
 * - which nextPendingIssues() treats as retryable, so the next cycle hands
 * it straight back to the Fixer, which discards the unverified diff before
 * redispatching. Nothing ever gave up on it, so this could repeat forever,
 * burning a full Tirion dispatch (and its timeout) every cycle on an issue
 * that can never reach a terminal state - which is exactly what happened:
 * 9 successful dispatches, 0 fixed, after 5+ hours.
 *
 * This sweep is the deterministic backstop the agents' own comments already
 * promise ("our own code still owns every invariant that must never depend
 * on an LLM getting it right"): after every cycle, any issue still
 * "in_progress" gets verified directly in code, no LLM involved. If
 * verify() throws (a real possibility - it shells out to sonar-scanner and
 * polls a live API), that counts as another failed attempt, not a hang.
 * Once an issue has been through this enough times without landing, it is
 * marked "skipped" instead of "pending" so it stops consuming every future
 * cycle's batch and a human can see it was given up on, not silently stuck.
 */
export async function reconcileStuckIssues(
  checkpoint: Checkpoint,
  maxAttempts = MAX_ATTEMPTS_PER_ISSUE,
  deps: { verify?: typeof verify } = {}
): Promise<void> {
  const doVerify = deps.verify ?? verify;

  for (const issue of Object.values(checkpoint.issues)) {
    if (issue.status !== "in_progress") continue;

    try {
      await doVerify(issue);
    } catch (err) {
      issue.lastError = (err as Error).message;
    }

    if (issue.status === "in_progress") {
      issue.status = issue.attempts >= maxAttempts ? "skipped" : "pending";
      await log("reconcile_stuck", { issue: issue.key, attempts: issue.attempts, newStatus: issue.status });
    }

    await saveCheckpoint(checkpoint);
  }
}

/**
 * Runs exactly one planning cycle through the Omega crew above. Checkpoints
 * are also saved inside dispatchFix/verifyFix themselves (after every single
 * issue, not after the whole cycle) - the save here just covers the plan
 * step's newly-discovered issues in case the process dies before any fix
 * tool call happens.
 */
export async function runCycle(checkpoint: Checkpoint, batchSize: number): Promise<CycleResult> {
  const crew = buildCrewForCycle(checkpoint, batchSize);

  await crew.kickoff({}, { executionId: `cycle-${checkpoint.projectKey}-${checkpoint.cycle + 1}` });
  await reconcileStuckIssues(checkpoint);
  await saveCheckpoint(checkpoint);

  const all: TrackedIssue[] = Object.values(checkpoint.issues);
  const result: CycleResult = {
    attempted: all.filter((i) => i.attempts > 0),
    fixed: all.filter((i) => i.status === "fixed"),
    failed: all.filter((i) => i.status === "failed"),
  };
  await log("omega_cycle_done", { cycle: checkpoint.cycle, fixed: result.fixed.length, failed: result.failed.length });
  return result;
}

export async function runReport(checkpoint: Checkpoint): Promise<string> {
  return generateMorningReport(checkpoint);
}
