import { spawn } from "node:child_process";
import type { TrackedIssue } from "../types.js";

/**
 * Adapter around Tirion (Sonar's coding agent, https://www.tirioncode.com).
 *
 * IMPORTANT: Tirion is in beta and its CLI surface may change. The exact
 * flags below are a best-effort based on common "headless coding agent"
 * conventions (a one-shot prompt + working directory, non-interactive).
 * Before the real overnight run, confirm with `tirion --help` and adjust
 * the `buildArgs` function below to match - do not trust this blindly.
 */
const TIRION_CMD = process.env.TIRION_CMD ?? "tirion";

function buildPrompt(issue: TrackedIssue): string {
  return [
    `Fix exactly one SonarQube issue and nothing else.`,
    `Rule: ${issue.rule}`,
    `Severity: ${issue.severity}`,
    `File: ${issue.component}${issue.line ? `:${issue.line}` : ""}`,
    `Sonar message: ${issue.message}`,
    ``,
    `Make the smallest change that resolves this specific issue. Do not`,
    `refactor unrelated code, do not touch other files, and do not suppress`,
    `the rule with an inline ignore comment unless the rule itself is the`,
    `wrong rule for this code (explain why in your summary if so).`,
  ].join("\n");
}

function buildArgs(issue: TrackedIssue, cwd: string): string[] {
  // Placeholder invocation - verify against `tirion --help`:
  return ["run", "--non-interactive", "--cwd", cwd, "--prompt", buildPrompt(issue)];
}

export interface TirionResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** Dispatches one issue to Tirion and waits for it to finish. One issue per
 * call is deliberate: it keeps each unit of work small enough that the
 * checkpoint after it lands is meaningful, and it keeps Tirion's diff
 * reviewable by the Verifier before anything is committed. */
export function dispatchToTirion(issue: TrackedIssue, cwd = process.cwd()): Promise<TirionResult> {
  return new Promise((resolve) => {
    const child = spawn(TIRION_CMD, buildArgs(issue, cwd), { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d.toString()));
    child.stderr?.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => {
      resolve({ ok: false, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on("exit", (code) => {
      resolve({ ok: code === 0, stdout, stderr });
    });
  });
}
