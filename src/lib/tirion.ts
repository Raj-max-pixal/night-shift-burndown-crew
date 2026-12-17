import { spawn } from "node:child_process";
import type { TrackedIssue } from "../types.js";

/**
 * Adapter around Tirion (Sonar's coding agent, https://www.tirioncode.com).
 *
 * Flags confirmed against the real docs.tirioncode.com/docs/automation/
 * page: `--prompt`/`-p` runs one prompt and exits, `--cd` sets the working
 * directory, `--prompt-permission-mode fail-on-ask` refuses anything that
 * would otherwise pause for interactive approval (required for an
 * unattended run), and `--format result-json` gives a single parseable
 * JSON object (`final_text`, `outcome`, `session_id`, `usage`) on stdout
 * instead of mixed prose.
 */
const TIRION_CMD = process.env.TIRION_CMD ?? "tirion";

export function buildPrompt(issue: TrackedIssue): string {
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

const TIRION_TIMEOUT_SECONDS = Number(process.env.TIRION_TIMEOUT_SECONDS ?? 180);

export function buildArgs(issue: TrackedIssue, cwd: string): string[] {
  return [
    "--cd", cwd,
    "--prompt-permission-mode", "fail-on-ask",
    "--format", "result-json",
    "--timeout", String(TIRION_TIMEOUT_SECONDS),
    "--prompt", buildPrompt(issue),
  ];
}

export interface TirionResult {
  ok: boolean;
  outcome?: string;
  finalText?: string;
  stdout: string;
  stderr: string;
}

export function parseResultJson(stdout: string): { outcome?: string; finalText?: string } {
  try {
    const parsed = JSON.parse(stdout.trim());
    return { outcome: parsed.outcome, finalText: parsed.final_text };
  } catch {
    return {};
  }
}

/** Dispatches one issue to Tirion and waits for it to finish. One issue per
 * call is deliberate: it keeps each unit of work small enough that the
 * checkpoint after it lands is meaningful, and it keeps Tirion's diff
 * reviewable by the Verifier before anything is committed. */
export function dispatchToTirion(
  issue: TrackedIssue,
  cwd = process.cwd(),
  tirionCmd = TIRION_CMD
): Promise<TirionResult> {
  return new Promise((resolve) => {
    const child = spawn(tirionCmd, buildArgs(issue, cwd), { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d.toString()));
    child.stderr?.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => {
      resolve({ ok: false, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on("exit", (code) => {
      // Exit codes per docs.tirioncode.com/docs/automation/: 0 completed,
      // 75 provider connection lost (safe to rerun), everything else is a
      // real failure for this issue.
      const { outcome, finalText } = parseResultJson(stdout);
      resolve({ ok: code === 0, outcome, finalText, stdout, stderr });
    });
  });
}
