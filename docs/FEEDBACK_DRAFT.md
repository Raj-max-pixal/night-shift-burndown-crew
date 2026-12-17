# Draft feedback — Tirion & Omega

Paste these into the hackathon feedback form (wording is a draft — read
through and adjust anything that doesn't match what actually happened
once the overnight run is done; the "friction" notes below are already
real, observed issues, not guesses).

## Tirion feedback

**What worked well:**
Tirion was the main driver of the fix loop in our project (SonarQube
Burndown Crew) — each quality-gate issue SonarCloud reported was handed
to Tirion as a scoped, single-issue prompt (file, line, rule, message),
which kept its diffs small and easy for our Verifier agent to re-test
and re-scan before committing. Per-issue invocation (rather than "fix
everything") made failures isolated and cheap to roll back.

**Friction / suggestions:**
- The non-interactive/headless CLI flags weren't obvious from the docs
  alone; we had to run `tirion --help` locally and adjust our wrapper
  (`src/lib/tirion.ts`) to match the real flags rather than guessing.
  A documented "scripting/CI mode" quick-reference would help agent
  builders wire it up faster.
- It'd help to have a machine-readable exit status or structured output
  (e.g. "no changes made" vs "changes made but tests not run") so an
  orchestrator doesn't have to infer success purely from the diff.

## Omega feedback

**What worked well:**
`defineCrew` + `agent`/`tool` was a clean fit for a small, linear
pipeline (Planner → Fixer → Verifier → Reporter) — task `context`
chaining (passing one task's JSON output into the next) meant we didn't
need to hand-roll any state passing between agents. `createProviderFromModel`
made it trivial to swap between a free local Ollama model and a paid
provider with one env var, which mattered since we wanted the agent loop
itself to run on something free.

**Friction / suggestions:**
- The published type declarations are the most reliable source of truth
  right now; some docs/examples describe a different, heavier API
  (society-tree style) that isn't what a small 3–4 agent crew needs —
  clearer "which API for which project size" guidance would save time.
- Tool `execute` return values must satisfy a strict `JsonValue` type —
  an optional object key typed as possibly `undefined` fails to compile.
  Worth a short note in the docs, since it's an easy first-time trip-up.
- With a small free local model (llama3.2 via Ollama), tool-call looping
  over a batch worked but wasn't 100% reliable on every item in a batch
  every time — not an Omega bug, just a note that small-model + agentic
  tool loops benefits from small batch sizes and idempotent/checkpointed
  tools (which is exactly what we built around it).

## One line for "best use of both together" (if asked)

Omega owns the loop and the resumable state; Tirion owns every actual
code edit. SonarQube Cloud's issue list is the shared queue between them,
so the two tools are structurally dependent on each other, not just used
side-by-side.
