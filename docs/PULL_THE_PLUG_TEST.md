# The pull-the-plug test

This is exactly what the hackathon's judges will do, and what
`scripts/pull-the-plug-test.sh` / `.ps1` automate.

## Manual steps (what to show in the demo video)

1. `npm run build && npm start` - let it run long enough to fix at least one
   real issue (watch `logs/run.log`; a `verify_ok` event means something
   landed).
2. Find the process and kill it **hard**, not gracefully:
   - Linux/macOS: `kill -9 <pid>`
   - Windows: `Stop-Process -Id <pid> -Force` (or just close the terminal)
3. Open `state/checkpoint.json`. Note which issues say `"status": "fixed"`
   and which say `"in_progress"` or `"pending"`.
4. Run `npm start` again (or `npm run resume` - they're the same command).
5. Watch `logs/run.log`: it should pick up with a `boot` event showing
   `resumedFromCycle` greater than 0, then keep going.
6. Open `state/checkpoint.json` again: every issue that said `"fixed"`
   before the kill must still say `"fixed"`, with the same `commitSha`.
   Nothing already-fixed gets re-attempted; only the interrupted one does.

## Automated version

```bash
npm run build
./scripts/pull-the-plug-test.sh 90 60   # run 90s, kill, run 60s more
```

or on Windows:

```powershell
npm run build
./scripts/pull-the-plug-test.ps1 -RunSecondsBeforeKill 90 -RunSecondsAfterRestart 60
```

It prints `PASS` or `FAIL` based on two checks: the count of `"fixed"`
issues in the checkpoint never goes down after the restart, and the run log
keeps growing after the restart (proof the crew is actually alive again, not
just that the file survived).

## Why this is safe to run on a real repo

The Verifier never commits anything that didn't pass both the project's
test suite and a fresh SonarQube quality gate check. Killing the process at
any point leaves the working tree in one of two states: mid-fix with
nothing committed (the next run resets it with `git checkout -- .`), or
cleanly committed from a already-verified fix. There is no state where a
kill can leave main broken.
