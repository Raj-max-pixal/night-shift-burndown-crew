1. The problem (0:00–0:20)
"Every repo has a SonarQube issue backlog nobody has time for. This crew of Omega agents works through it overnight, hands each fix to Tirion, and only trusts it enough to commit after re-running tests and a fresh SonarQube scan."

2. Architecture, fast (0:20–0:50)
Four agents, one tool each: Planner (pulls SonarQube's open issues) → Fixer (hands one to Tirion) → Verifier (tests + rescan + quality gate before committing) → Reporter (writes a Morning Report, including what it gave up on). Say it's judged on SonarQube actually gating the merge, not bolted on as an afterthought.

3. Live run (0:50–1:40) — ⚠️ wait for my confirmation before filming this
Show logs/run.log tailing, fix_dispatch_ok → verify_ok with a real commit sha, then git log showing that commit. I have a verification run live right now checking exactly this — whether a real code change lands, not an empty commit (that's the bug I found and fixed in your last "fix," so I want to confirm it's actually fixed before you record a claim on camera).

4. Pull the plug (1:40–2:20) — safe to film now, this is solid
Kill the process hard (Stop-Process -Force on Windows) mid-run, on camera. Show state/checkpoint.json still has the fixed issue marked fixed. Restart with the same command — show the boot log event with a higher resumedFromCycle, and a new issue getting worked without the old one being redone. This is genuinely proven: tests cover it, and scripts/pull-the-plug-test.ps1 exercises it directly.

5. Morning Report, honestly (2:20–2:50) — safe to film now
Open a real reports/morning-report-*.md. Read the headline numbers out loud, including the failed/skipped ones — say explicitly "it tells me what it gave up on, not just a win count." That honesty is a named judging criterion for this hackathon, so say it out loud, don't just show it.

6. Close (2:50–3:00)
"Checkpointed after every issue, nothing committed unverified, quality gate on main passing right now." Point at the SonarCloud dashboard on screen as you say "passing right now."

Why "is it live" matters for #3 specifically

Don't claim a fix "landed" in the video unless you've watched it happen in a run after my last two pushes (commits be231ba and 27436e2). The run I kicked off is still going — I'll tell you the real outcome the moment it finishes, and you should film that segment only once I confirm it's a genuine code change, not another empty commit. Everything else above (pull-the-plug, honest reporting, quality gate) is already independently verified and safe to record today

What you can explain — no UI needed, and that's normal for this project:

This is a backend/CLI agent tool, not an app with a screen. Your "visuals" are: the terminal output scrolling live, a log file, a JSON checkpoint file, git log, and SonarCloud's own dashboard (that's an external web page you're using, not one you built — totally fine to show as evidence, judges expect it). Four things to point the camera at:

1. Terminal running npm start / the GitHub Actions log — shows the agents working in real time (plan, fix_start, verify_ok).
2. git log — the actual commit a fix produced, with a real SHA.
3. state/checkpoint.json — proof of resumability (what survives a kill).
4. SonarCloud's quality-gate page — proof the "gate passing on main" claim is real, not asserted.

No frontend required. That's the whole demo.

Is it working — clearly, right now:

- ✅ Confirmed working: build, full test suite, CI quality gate on master (green right now), checkpointing/resume (code-tested and exercised by pull-the-plug-test), honest reporting (failures/skips shown, not hidden).
- ❓ Not yet confirmed: whether a real code fix lands cleanly end-to-end on the current code. That's exactly what I'm checking right now — I triggered a live run 6 minutes ago, it's still going (Ollama/Tirion install + crew cycles takes time before the first real fix attempt even starts).


-------


What happens each night:

SonarCloud finds the problems. It scans your repo's code and keeps a list of issues, such as bugs, bad patterns and security risks.
The Planner agent reads that list.
The Fixer agent hands one issue at a time to Tirion, an AI coding tool, which tries a small code fix.
The Verifier agent reruns your tests and a fresh SonarCloud scan. It commits the fix only if both pass, and throws it away if not.
The Reporter agent writes the Morning Report. It lists what got fixed (with the commit), what failed and why, and what it gave up on.
So the report covers both the problems SonarCloud found and what the crew did about each one.
