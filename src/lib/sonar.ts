import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { SonarIssue } from "../types.js";

const HOST = process.env.SONAR_HOST_URL ?? "https://sonarcloud.io";
const TOKEN = process.env.SONAR_TOKEN ?? "";
const PROJECT_KEY = process.env.SONAR_PROJECT_KEY ?? "";

function authHeaders(): Record<string, string> {
  if (!TOKEN) {
    throw new Error("SONAR_TOKEN is not set. Copy .env.example to .env and fill it in.");
  }
  return { Authorization: `Bearer ${TOKEN}` };
}

/** Sonar caps page size at 500; the old code read only the first 100 issues,
 * so anything past that was invisible to the crew. Pages until exhausted. */
const SEARCH_PAGE_SIZE = 500;

/** GET /api/issues/search - the Planner's work queue source. Walks every page. */
export async function fetchOpenIssues(projectKey = PROJECT_KEY): Promise<SonarIssue[]> {
  const all: SonarIssue[] = [];
  for (let page = 1; ; page++) {
    const url = new URL("/api/issues/search", HOST);
    url.searchParams.set("componentKeys", projectKey);
    url.searchParams.set("resolved", "false");
    url.searchParams.set("ps", String(SEARCH_PAGE_SIZE));
    url.searchParams.set("p", String(page));
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) {
      throw new Error(`SonarQube issues/search failed: ${res.status} ${await res.text()}`);
    }
    const body = (await res.json()) as {
      issues: Array<{
        key: string;
        rule: string;
        severity: string;
        component: string;
        line?: number;
        message: string;
      }>;
      paging?: { total: number; pageIndex: number; pageSize: number };
    };
    for (const i of body.issues) {
      all.push({
        key: i.key,
        rule: i.rule,
        severity: i.severity,
        component: i.component,
        line: i.line,
        message: i.message,
      });
    }
    const total = body.paging?.total ?? 0;
    if (!body.paging || body.issues.length === 0 || all.length >= total) break;
  }
  return all;
}

/** GET /api/qualitygates/project_status - what the hackathon rules call
 * "the quality gate passing on main". */
export async function getQualityGateStatus(
  projectKey = PROJECT_KEY
): Promise<{ status: "OK" | "ERROR" | "NONE"; raw: unknown }> {
  const url = new URL("/api/qualitygates/project_status", HOST);
  url.searchParams.set("projectKey", projectKey);
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) {
    throw new Error(`SonarQube quality gate check failed: ${res.status} ${await res.text()}`);
  }
  const body = (await res.json()) as { projectStatus: { status: "OK" | "ERROR" | "NONE" } };
  return { status: body.projectStatus.status, raw: body };
}

/**
 * Shells out to the sonar-scanner CLI to re-analyze the repo after a fix.
 * Requires sonar-scanner on PATH (see docs/SETUP.md) - this project does not
 * vendor it. Resolves once the scanner process exits; the caller is
 * responsible for polling the resulting background task (see pollTask).
 */
const SCANNER_TIMEOUT_MS = Number(process.env.SCANNER_TIMEOUT_MS ?? 5 * 60 * 1000);

/** Sonar flags a bare command name here (S4036: PATH can be hijacked by
 * anything writable earlier on it, e.g. a compromised CI step). Same fix as
 * TIRION_CMD in tirion.ts: let the caller pin an absolute path. CI sets this
 * to the exact installed binary (see overnight-crew.yml); the bare name
 * stays only as the local-dev default, where PATH is the user's own. */
const SONAR_SCANNER_CMD = process.env.SONAR_SCANNER_CMD ?? "sonar-scanner";

/** sonar-scanner has no built-in --timeout, unlike Tirion, so a hung process
 * (e.g. a first-run JRE/plugin download that stalls) would otherwise block
 * the whole crew forever with nothing logged - killing it after
 * SCANNER_TIMEOUT_MS turns that into an ordinary "this fix failed". */
export function runScanner(
  projectKey = PROJECT_KEY,
  scannerCmd = SONAR_SCANNER_CMD
): Promise<{ ceTaskId: string | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      scannerCmd,
      [
        `-Dsonar.projectKey=${projectKey}`,
        `-Dsonar.organization=${process.env.SONAR_ORG ?? ""}`,
        `-Dsonar.host.url=${HOST}`,
        `-Dsonar.token=${TOKEN}`,
      ],
      { stdio: "inherit" }
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`sonar-scanner timed out after ${SCANNER_TIMEOUT_MS}ms`));
    }, SCANNER_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", async (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`sonar-scanner exited with code ${code}`));
        return;
      }
      try {
        const report = await readFile(".scannerwork/report-task.txt", "utf8");
        const match = report.match(/ceTaskId=(.+)/);
        resolve({ ceTaskId: match ? match[1].trim() : null });
      } catch {
        resolve({ ceTaskId: null });
      }
    });
  });
}

/** GET /api/ce/task - poll until the background analysis finishes, so the
 * Verifier never checks the quality gate against a stale, pre-fix scan. */
export async function waitForAnalysis(
  ceTaskId: string,
  { timeoutMs = 120_000, intervalMs = 3_000 } = {}
): Promise<"SUCCESS" | "FAILED" | "CANCELED" | "TIMEOUT"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const url = new URL("/api/ce/task", HOST);
    url.searchParams.set("id", ceTaskId);
    const res = await fetch(url, { headers: authHeaders() });
    const body = (await res.json()) as { task: { status: string } };
    if (body.task.status === "SUCCESS" || body.task.status === "FAILED" || body.task.status === "CANCELED") {
      return body.task.status as "SUCCESS" | "FAILED" | "CANCELED";
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return "TIMEOUT";
}
