import { appendFile, mkdir } from "node:fs/promises";

const LOG_PATH = "logs/run.log";

/**
 * Append-only run log, flushed to disk on every line. This is the artifact
 * the submission points judges at to prove 6+ hours of unattended work: a
 * continuous, timestamped trail with no gaps longer than one heartbeat
 * interval, spanning the required window.
 */
export async function log(event: string, details?: Record<string, unknown>): Promise<void> {
  await mkdir("logs", { recursive: true });
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    pid: process.pid,
    event,
    ...details,
  });
  await appendFile(LOG_PATH, line + "\n", "utf8");
  console.log(line);
}

export async function heartbeat(checkpointSummary: Record<string, number>): Promise<void> {
  await log("heartbeat", { ...checkpointSummary });
}
