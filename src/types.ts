export type IssueStatus =
  | "pending"
  | "in_progress"
  | "fixed"
  | "failed"
  | "skipped";

export interface SonarIssue {
  key: string;
  rule: string;
  severity: string;
  component: string;
  line?: number;
  message: string;
}

export interface TrackedIssue extends SonarIssue {
  status: IssueStatus;
  attempts: number;
  lastError?: string;
  fixedAt?: string;
  commitSha?: string;
}

export interface Checkpoint {
  /** SonarQube quality gate project key this run is burning down. */
  projectKey: string;
  /** Monotonically increasing cycle counter, bumped once per planner pass. */
  cycle: number;
  /** Every issue the planner has ever seen, keyed by Sonar issue key. */
  issues: Record<string, TrackedIssue>;
  /** ISO timestamp of the last successful checkpoint write. */
  updatedAt: string;
  /** ISO timestamp this crew first started working on this project. */
  startedAt: string;
}

export interface CycleResult {
  attempted: TrackedIssue[];
  fixed: TrackedIssue[];
  failed: TrackedIssue[];
}
