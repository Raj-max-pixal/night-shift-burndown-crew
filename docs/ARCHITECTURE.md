# Architecture

```
                 ┌─────────────────────────────────────────┐
                 │        state/checkpoint.json              │
                 │  (atomic write: tmp file + rename)        │
                 │  one entry per Sonar issue key, ever seen │
                 └───────────────▲─────────────┬─────────────┘
                                 │ read         │ write after
                                 │ on boot      │ every single issue
┌────────────┐   get_next_batch │              │
│  Planner   │──────────────────┘              │
│  (Omega    │  SonarQube Cloud /api/issues/    │
│   agent)   │  search → merge into checkpoint  │
└─────┬──────┘                                  │
      │ batch of issue keys (Crew task context)  │
      ▼                                          │
┌────────────┐  dispatch_fix(issueKey)           │
│   Fixer    │─────────────────► Tirion CLI      │
│  (Omega    │   one issue per call, minimal diff│
│   agent)   │                                   │
└─────┬──────┘                                  │
      │ issue keys attempted                     │
      ▼                                          │
┌────────────┐  verify_fix(issueKey)              │
│  Verifier  │──► npm test ──► sonar-scanner ──►  │
│  (Omega    │     quality gate check             │
│   agent)   │  pass → git commit, mark "fixed"   │
└─────┬──────┘  fail → discard diff, mark "failed"─┘
      │
      ▼
┌────────────┐  write_report()
│  Reporter  │──────────────────► reports/morning-report-*.md
│  (Omega    │
│   agent)   │
└────────────┘
```

## Why this shape

- **Omega owns orchestration, not safety.** The four agents decide *when*
  and *how many times* to call their tool; the tools themselves
  (`src/agents/*.ts`, `src/lib/*.ts`) are plain, deterministic TypeScript.
  An LLM agent calling things in a slightly wrong order can waste a cycle,
  but it can never corrupt the checkpoint or commit an unverified fix -
  those invariants are enforced in code, independent of the model.
- **One issue at a time, checkpointed immediately after.** `dispatch_fix`
  and `verify_fix` both call `saveCheckpoint()` themselves, right after
  they run - not at the end of a batch. That's what makes the
  "pull-the-plug" test pass: the worst a kill can do is lose the one issue
  that was mid-flight, never anything already landed.
- **Commit only after verification.** `verifier.ts` runs tests, re-scans
  with SonarQube, waits for that scan's background task, and checks the
  quality gate - only then does it `git commit`. Anything that fails any of
  those steps gets `git checkout -- . && git clean -fd` instead of a commit.
- **Tirion and Omega genuinely work together, not side by side.** Omega's
  Fixer agent is the thing that calls Tirion, per issue, with a scoped
  prompt built from that issue's actual SonarQube data
  (`src/lib/tirion.ts`). SonarQube isn't just a CI gate bolted on after the
  fact - it is literally the work queue the whole crew burns down
  (`src/agents/planner.ts`, `src/lib/sonar.ts`).

## A known limitation of relying on a small free model to loop

The Fixer and Verifier agents' instructions ask the model to call its tool
once per issue in a batch, in order. Tested directly against a free local
model (`ollama:llama3.2`) with a 3-item batch, it looped correctly both
times it was tried - but a small model is not guaranteed to process every
item in a larger batch every time. This is deliberately not a safety
problem: an issue the model fails to call `dispatch_fix`/`verify_fix` on
just stays `"pending"` and gets picked up again next cycle by the Planner -
it is never silently dropped, half-fixed, or committed without
verification. It only costs some throughput, not correctness. Keep
`MAX_ISSUES_PER_CYCLE` small (5 or fewer) if you're running on a small
local model; a stronger hosted model (set via `MODEL_SPEC`) will loop more
reliably over bigger batches.
