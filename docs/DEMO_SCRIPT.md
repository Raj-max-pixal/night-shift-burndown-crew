# Demo video script (≤ 3 minutes)

Target: 2:30, so there's buffer. Screen-record the terminal + an editor tab
with `state/checkpoint.json` open, refreshing.

**0:00–0:20 — The problem**
"Every repo has a backlog of SonarQube issues nobody has time to work
through during the day. Night Shift Burndown Crew is a team of Omega agents
that works through that backlog overnight, using Tirion to write the actual
fixes, and only trusts a fix enough to commit it after re-running tests and
SonarQube."

**0:20–0:50 — Architecture, fast**
Show `docs/ARCHITECTURE.md`'s diagram for 10 seconds, then say it in one
breath: "Planner reads SonarQube's open issues. Fixer hands each one to
Tirion. Verifier re-tests and re-scans before committing. Reporter writes a
Morning Report. Every one of those is an Omega agent with exactly one tool."

**0:50–1:40 — Live run**
Start it (`npm start`). Show `logs/run.log` tailing with real events:
`plan`, `fix_start`, `fix_dispatch_ok`, `verify_ok` with a real commit sha.
Cut to `git log` showing the commit message
`fix(sonar): resolve ... [issue-key]`. Cut to the SonarQube Cloud dashboard
showing the quality gate green on `main`.

**1:40–2:20 — Pull the plug**
Kill the process hard on camera (`kill -9` / Stop-Process -Force). Show
`state/checkpoint.json` with the fixed issue still marked fixed. Restart it.
Show the log picking back up with a `boot` event and a higher
`resumedFromCycle`, and a *new* issue getting fixed without the old one
being touched again.

**2:20–2:50 — Morning Report**
Open the generated `reports/morning-report-*.md`. Read the headline numbers
and one line from "What the crew tried and gave up on" out loud - the point
being it's honest about failures, not just a win counter.

**2:50–3:00 — Close**
"Six hours unattended, checkpointed after every single issue, nothing
committed unverified. That's Night Shift Burndown Crew."

## Recording checklist

- [ ] Terminal font size large enough to read on a phone screen
- [ ] `logs/run.log` and `state/checkpoint.json` both visible at some point
- [ ] SonarQube Cloud dashboard shown with the real project, gate passing
- [ ] The actual `kill -9` / `Stop-Process -Force` moment is on camera, not
      narrated after the fact - judges are told to check for this
- [ ] Morning Report shown, including at least one honest failure if there
      is one
- [ ] Under 3:00 total
