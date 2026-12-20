import { loadCheckpoint, summarize } from "./lib/checkpoint.js";
import { log, heartbeat } from "./lib/logger.js";
import { runCycle, runReport } from "./omega/crew.js";

try {
  // Node >=20.6 built-in; no dotenv dependency needed.
  process.loadEnvFile?.(".env");
} catch {
  // .env is optional locally if the shell already exports these vars.
}

const CYCLE_INTERVAL_MS = Number(process.env.CYCLE_INTERVAL_MS ?? 10 * 60 * 1000); // 10 min, only when idle
const BUSY_CYCLE_GAP_MS = Number(process.env.BUSY_CYCLE_GAP_MS ?? 5 * 1000); // gap between batches while work remains
const MAX_ISSUES_PER_CYCLE = Number(process.env.MAX_ISSUES_PER_CYCLE ?? 5);
const REPORT_EVERY_N_CYCLES = Number(process.env.REPORT_EVERY_N_CYCLES ?? 6); // ~hourly at 10 min/cycle
// Optional: for CI jobs with a hard wall-clock cap (e.g. GitHub Actions'
// 360-minute limit on free runners). Leave unset for a real overnight run
// on a machine that stays on - it then loops until killed, which is the
// "pull the plug" scenario itself. When set, the loop exits cleanly (final
// report written) with time to spare instead of being hard-killed mid-cycle.
const MAX_RUN_MINUTES = process.env.MAX_RUN_MINUTES ? Number(process.env.MAX_RUN_MINUTES) : undefined;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required. Copy .env.example to .env and fill it in.`);
  return value;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * start/resume are the same command on purpose: loadCheckpoint() already
 * resumes from disk if state/checkpoint.json exists, and does a fresh start
 * if it doesn't. This is exactly what the "pull-the-plug" test exercises -
 * kill this process and run the same command again.
 */
async function runForever(): Promise<void> {
  const projectKey = requireEnv("SONAR_PROJECT_KEY");
  const checkpoint = await loadCheckpoint(projectKey);

  await log("boot", { projectKey, resumedFromCycle: checkpoint.cycle, summary: summarize(checkpoint) });

  let cyclesSinceReport = 0;
  const deadline = MAX_RUN_MINUTES ? Date.now() + MAX_RUN_MINUTES * 60 * 1000 : undefined;

  for (;;) {
    if (deadline && Date.now() >= deadline) {
      await log("deadline_reached", { maxRunMinutes: MAX_RUN_MINUTES });
      await runReport(checkpoint);
      return;
    }

    try {
      const result = await runCycle(checkpoint, MAX_ISSUES_PER_CYCLE);
      await log("cycle_done", {
        cycle: checkpoint.cycle,
        attempted: result.attempted.length,
        fixed: result.fixed.length,
        failed: result.failed.length,
      });
    } catch (err) {
      // A cycle throwing is not fatal - log it and keep the crew alive for
      // the next interval rather than letting one bad cycle end the night.
      await log("cycle_error", { error: (err as Error).message });
    }

    await heartbeat(summarize(checkpoint));

    cyclesSinceReport += 1;
    if (cyclesSinceReport >= REPORT_EVERY_N_CYCLES) {
      await runReport(checkpoint);
      cyclesSinceReport = 0;
    }

    // Only idle-wait the full interval when there is genuinely nothing left
    // to do. While issues are still pending, the next batch goes after a
    // short gap - previously every cycle slept 10 minutes even with 100+
    // issues queued, which was most of the wall-clock time of the night.
    const hasPendingWork = summarize(checkpoint).pending > 0;
    const wait = hasPendingWork ? BUSY_CYCLE_GAP_MS : CYCLE_INTERVAL_MS;
    const remaining = deadline ? deadline - Date.now() : undefined;
    await sleep(remaining !== undefined ? Math.max(0, Math.min(wait, remaining)) : wait);
  }
}

async function runReportOnce(): Promise<void> {
  const projectKey = requireEnv("SONAR_PROJECT_KEY");
  const checkpoint = await loadCheckpoint(projectKey);
  const path = await runReport(checkpoint);
  console.log(`Morning report written to ${path}`);
}

const command = process.argv[2] ?? "start";

switch (command) {
  case "start":
  case "resume":
    runForever().catch((err) => {
      console.error(err);
      process.exit(1);
    });
    break;
  case "report":
    runReportOnce().catch((err) => {
      console.error(err);
      process.exit(1);
    });
    break;
  default:
    console.error(`Unknown command "${command}". Use: start | resume | report`);
    process.exit(1);
}
