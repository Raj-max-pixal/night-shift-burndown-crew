# Setup

Everything here is free for this hackathon (Tirion is free in beta, SonarQube
Cloud is free for public projects, Omega is Apache-2.0, and you can run a
free local model via Ollama instead of paying for a hosted one).

## 1. SonarQube Cloud (required)

1. Go to sonarcloud.io and sign in with GitHub.
2. "+" → Analyze new project → pick this repo (`night-shift-burndown-crew`)
   once it exists on GitHub.
3. Choose the free plan for public projects.
4. Note your **organization key** and the **project key** it assigns.
5. My Account → Security → generate a token. This is `SONAR_TOKEN`.
6. Put `SONAR_TOKEN`, `SONAR_ORG`, `SONAR_PROJECT_KEY` into `.env` (copy
   `.env.example` first) AND into the repo's GitHub Actions secrets
   (Settings → Secrets and variables → Actions → New repository secret →
   `SONAR_TOKEN`), so `.github/workflows/sonarqube.yml` can run.
7. Edit `sonar-project.properties` at the repo root: replace the two
   `CHANGE_ME_...` lines with your real project key and organization.
8. Install the scanner CLI locally so the Verifier agent can re-scan after
   each fix: https://docs.sonarsource.com/sonarqube-cloud/advanced-setup/ci-based-analysis/sonarscanner-cli/
   (or `brew install sonar-scanner` / `choco install sonarscanner-msbuild-net`
   on Windows, or just download the zip and put it on PATH).

## 2. Tirion (required)

1. Download it from tirioncode.com (desktop + terminal, beta, free).
2. Run `tirion --help` once installed and compare it against
   `src/lib/tirion.ts` - the exact non-interactive invocation flags in that
   file are a best guess written before this machine had Tirion installed.
   Update `buildArgs()` there to match reality.
3. Point Tirion at a model: either a hosted provider (needs that provider's
   API key) or a local model via Ollama/LM Studio. Tirion documents 31
   providers - pick any that work for free/cheap on your evaluation needs.
4. If `TIRION_CMD` isn't just `tirion` on your PATH, set it in `.env`.

## 3. Omega (required)

1. `npm install` in this repo already pulled `@future-agi/omega-core`,
   `@future-agi/omega-sdk`, `@future-agi/omega-memory` - nothing extra to
   install for the library itself.
2. Needs Node >=22.18 (`node --version` to check).
3. The crew defaults to a **free local model** via Ollama
   (`MODEL_SPEC=ollama:llama3.1`, see `src/omega/crew.ts`). Install Ollama
   (ollama.com) and `ollama pull llama3.1`, or set `MODEL_SPEC` in `.env` to
   a hosted model (e.g. `anthropic:claude-sonnet-4-6`) and export that
   vendor's API key env var instead.
4. Do NOT `npm install` anything from the `@omega` scope (different,
   unrelated package) - the hackathon rules call this out explicitly.

## 4. Running it

```bash
cp .env.example .env   # fill in SONAR_TOKEN / SONAR_ORG / SONAR_PROJECT_KEY
npm install
npm run build
npm start               # same as "resume" - picks up state/checkpoint.json if present
```

Leave it running. `logs/run.log` grows with one JSON line per heartbeat and
per agent step - that log is the "6 hours unattended, with proof" deliverable.
`npm run report` regenerates the Morning Report on demand.

## 5. Before you submit

This matters for qualification, not just polish: the rules require **Tirion
to be the main tool used to build the project**. This repo's current state
was scaffolded with help from another AI coding tool to get the plumbing
(checkpointing, SonarQube API client, Omega wiring) working and type-checked
quickly. Before submitting, open Tirion on this repo and have it do real,
visible work - extend the agents, fix issues Tirion itself finds, iterate on
the prompts in `src/omega/crew.ts` and `src/lib/tirion.ts` - so the commit
history actually shows Tirion as the primary builder, honestly.
