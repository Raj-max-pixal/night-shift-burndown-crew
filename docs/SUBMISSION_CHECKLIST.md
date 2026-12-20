# Submission checklist

> **Branch note:** the default branch is `master`, not `main`. Wherever this
> checklist says "main" (for example, "quality gate passing on main"), it
> means `master`.

Everything below either exists already, or needs one action from a real
account (SonarCloud, Tirion, X/LinkedIn, WeMakeDevs) that nobody else can
take for you — each is marked with exactly what to do.

## Already done

- [x] Public GitHub repo, started during the hackathon:
      https://github.com/Raj-max-pixal/night-shift-burndown-crew
- [x] README explaining the agents and how to run them
- [x] Omega agents (Planner/Fixer/Verifier/Reporter) wired and compiling
      against the real `@future-agi/omega-core`/`omega-sdk` packages
- [x] SonarQube Cloud API client, quality-gate check, scanner trigger code
- [x] Per-issue atomic checkpointing, verified with a standalone resume test
- [x] `scripts/pull-the-plug-test.sh` / `.ps1` automated restart test
- [x] GitHub Actions workflow for the SonarQube quality gate
- [x] Local free model wired up and confirmed reachable (Ollama, see below)

## Needs you - SonarQube Cloud (~10 minutes)

1. sonarcloud.io → sign in with GitHub (Raj-max-pixal) → "+" → Analyze new
   project → this repo.
2. Copy the org key and project key it gives you.
3. My Account → Access Tokens → generate a token (sonarcloud.io/account/security).
4. Put `SONAR_TOKEN` / `SONAR_ORG` / `SONAR_PROJECT_KEY` in `.env` (already
   created locally from `.env.example` - just fill in the three blanks).
5. Add the same `SONAR_TOKEN` as a GitHub Actions secret on the repo
   (Settings → Secrets and variables → Actions) so the quality-gate
   workflow can run.
6. Edit `sonar-project.properties` - replace both `CHANGE_ME_...` lines.
7. Install the `sonar-scanner` CLI so the Verifier agent can re-scan
   locally (link + exact commands in `docs/SETUP.md`).

## Needs you - Tirion (~5 minutes, this machine specifically)

The installer modifies your PATH and registry, which this environment's
own safety controls correctly reserve for you to run, not me. One command,
paste it into PowerShell yourself:

```powershell
irm https://raw.githubusercontent.com/tirioncode/tirion/main/install.ps1 | iex
```

Then run `tirion --help` and compare its non-interactive/headless flags
against `src/lib/tirion.ts`'s `buildArgs()` - update that function if the
real flags differ from the guess already there.

## Needs you - the overnight run

Once `.env` has real Sonar values and Tirion is installed:

```powershell
npm run build
npm start
```

I can watch `logs/run.log` with you and tell you what's happening at any
point, but actually letting it sit for 6+ hours is a "leave it running"
thing, not something I can compress into one message.

## Needs you - the demo video (I cannot record this myself)

Script and shot list are in `docs/DEMO_SCRIPT.md`. Any free screen
recorder works (Windows: Win+Alt+R for Xbox Game Bar's built-in recorder,
no install needed). I can watch the terminal with you in real time and
tell you exactly when to hit record / kill the process / restart it, if
that helps with timing.

## Needs you - social posts (drafted, not sent - see below)

Copy-paste drafts are in this checklist's sibling note; I did not post
these myself since posting requires your logged-in X/LinkedIn, which you
asked me not to touch.

## Needs you - the actual submission form

wemakedevs.org's project page needs your WeMakeDevs account login.
