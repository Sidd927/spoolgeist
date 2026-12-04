# Kiro engineering hooks

Four hooks live in `.kiro/hooks/`. Kiro wrote them on 2 Dec 2026 (commit `c70e0a1`, with provenance recording added in `91c32ee`). On 3 Dec 2026 Claude Code investigated how they actually execute, added explicit timeouts, and hardened the runner and the evidence tool (decision D50). That investigation is recorded below.

| Hook | File | Trigger | Matcher | Timeout | Action |
|---|---|---|---|---|---|
| Core safety regression check | `core-safety-regression.json` | PostFileSave | `packages/core/src/.*\.ts$` | 60 s | `node scripts/hooks/runner.mjs core-safety npx vitest run packages/core` |
| Frontend honesty guard | `frontend-honesty-guard.json` | PostFileSave | `packages/app/src/frontend/.*\.tsx$` | 60 s | `node scripts/hooks/runner.mjs honesty-guard npm run test:honesty` |
| Release readiness check | `release-readiness.json` | PostTaskExec | none | 180 s | `node scripts/hooks/runner.mjs release-check npm run release-check` (typecheck, full tests, build, `npm audit`; about 8 s measured) |
| Pending hook-failure report | `pending-failure-report.json` | UserPromptSubmit | none | 10 s | `node scripts/hooks/report.mjs` |

## How Kiro 1.5.49 runs a command hook
Source: the installed Kiro IDE 1.5.49 bundle (`Kiro.app/.../kiro.kiro-agent/dist/extension.js`), read on 3 Dec 2026, checked against Kiro's own records of this project. This is what that version does. It is not a documented contract and may change.

- **Files.** Workspace hooks are `.kiro/hooks/*.json` in the `version`/`hooks[]` format used here (the "v2" hook system). Triggers include `PostFileSave`, `UserPromptSubmit` and `PostTaskExec`. Hooks are loaded for an **agent session**: the log line `hooks.reload.loaded` reports what was read at session start, and a file watcher picks up hook files added later.
- **When `PostFileSave` fires.** It is dispatched from the agent's tool handling, when **Kiro's agent writes a file through its own file tools** (`fs_write`, `str_replace`, …). The matcher is a regular expression tested against that file's path. We found no code path that fires it on a save you make in the editor (⌘S). Edits the agent makes through a shell command (`sed`, heredocs) do not fire it either.
- **Invocation.** The command runs with `shell: true` and cwd set to the workspace root, in its own process group. `${WORKSPACE_ROOT}` is substituted.
- **stdin.** Kiro writes one JSON object to stdin and then closes stdin: `{session_id, hook_event_name, cwd}`. `PostFileSave` adds `file_path`; `UserPromptSubmit` adds `prompt`; `PostTaskExec` adds `spec_name`, `task_name` and `task_success` (always `true` in this version).
- **Timeout.** `timeout` in seconds, default 60. On expiry Kiro sends SIGTERM to the whole process group, then SIGKILL 2 s later.
- **Output.** For `UserPromptSubmit`, exit code 0 means stdout is injected into the agent's context for that turn, and exit 2 **blocks** the prompt (stderr is shown). For `PostFileSave` and `PostTaskExec`, neither stdout nor stderr is forwarded to the agent, whatever the exit code. Hence the two-stage design: a check writes its result to `.kiro/hooks/state/<check>.json` (gitignored), and the reporter surfaces failures on the next prompt. The reporter always exits 0 and never reads stdin, so it never reads the prompt.
- **What Kiro records.** For each hook it runs during an agent turn, Kiro persists a `ContextualHookInvoked` event (hook file, name, action type, status) in its session store, `~/.kiro/sessions/<workspace>/<session>/`. It does not persist the exit code. In the bundle we read, the `UserPromptSubmit` path logs its injection only at debug level, so a missing record for that hook is **not** evidence that it did not fire.

## Evidence, by source
Run it yourself on the machine that ran Kiro:

```bash
node scripts/hooks/evidence.mjs --kiro
```

It prints the runner's status files, then Kiro's own `ContextualHookInvoked` records for this repository's hooks. Each record shows the agent file write that preceded it, and the output marks which status files a Kiro record corroborates. Privacy: it prints only hook names and files, times, statuses, a 12-character hash of the session id, and repo-relative paths of the triggering writes. It never prints prompts, file contents or model output.

| Hook | Configured | Tested by hand | Simulated (Kiro-shaped stdin) | **Observed firing in Kiro** | Run recorded `via=hook-stdin` |
|---|---|---|---|---|---|
| Core safety regression check | yes | yes, pass and failure paths (2 Dec, `via=direct`) | yes (3 Dec): pass, fail, timeout/SIGTERM, privacy | **Yes: 17 Kiro records**, 2 Dec 04:46–05:32Z. Each came 1–2 s after a Kiro agent `fs_write`/`str_replace` to a `packages/core/src/*.ts` file, and those writes also number exactly 17. Kiro marked each run "completed". Exit codes were not recorded: the runner of that time recorded no provenance, and later hand runs overwrote its status files. | no |
| Frontend honesty guard | yes | yes, pass and failure paths (2 Dec) | covered by the shared runner tests | **No.** Kiro's agent made no file-tool write to a frontend `.tsx` file after the hook existed (its 10 frontend writes were `.ts` test files), so the hook never had a trigger. | no |
| Pending hook-failure report | yes | yes, the reporter in isolation | yes (3 Dec): failure reported, prompt never read or stored, exit 0 | **No record.** Kiro does not appear to persist one for this trigger (see above). The reporter's text never appears in a user turn of the persisted transcript; it appears only in the agent's own hand runs. Delivery into the agent's context is **not observed**. | no |
| Release readiness check | yes | yes (typecheck, tests, build, audit) | covered by the shared runner tests | **Yes: 30 Kiro records**, 2 Dec 04:47–06:55Z, after spec-task executions (often in pairs). The surviving `release-check.json` (passed, finished 06:55:26.280Z) is corroborated by Kiro's record at 06:55:26.286Z. Kiro's terminal log shows no hand run of `release-check` at that time, so this is a **Kiro-fired passing run**. That runner did not record `via`. | no |

**What the 3 Dec editor-save probe showed.** Saving `packages/core/src/index.ts` in the editor at 18:57 IST (a temporary comment, still uncommitted in the working tree) produced no Kiro record and no status-file change. That matches the contract above as we read it: we found no code path that fires a `PostFileSave` hook on an editor save. It is not evidence that the hook is broken.

**Corrections to the 2 Dec closeout.**
- It said Kiro's logs contained "no hook-subsystem lines at all". That was wrong: the IDE log has `hooks.reload.loaded` and 47 `ContextualHookInvoked` entries, and the session store holds the 47 records summarised above. The earlier search used a pattern that did not match them.
- It said no hook had been observed firing. Two hooks had fired, 47 times in total.
- Its manual procedure (save in the editor) did not work in our test, and as far as we can read Kiro 1.5.49, it could not have.

### Why there is still no `via=hook-stdin` row
Every Kiro-fired run above happened on 2 Dec 04:46–06:55Z, **before** the provenance-recording runner existed (`91c32ee`, 08:21Z). After that, the Kiro session edited files only through shell commands, which fire no `PostFileSave` hook. No further spec tasks ran, so `PostTaskExec` did not fire. The 3 Dec simulations write to temporary state directories only. **No `via=hook-stdin` status file has been fabricated, and none exists in `.kiro/hooks/state/`.**

## Remaining manual verification (needs the Kiro IDE; cannot be done from outside it)
The blocker is that each trigger needs Kiro's own agent to act. Do this in a **new** Kiro agent session, opened after these hook files are in place:

1. **Core safety (PostFileSave).** Ask the Kiro agent: *"Using your file-edit tool (not a shell command), append a blank line to the end of packages/core/src/index.ts, then remove it the same way."* Then run `node scripts/hooks/evidence.mjs --kiro`. Expected: a new `core-safety-regression.json` record right after a `str_replace packages/core/src/index.ts` (or `fs_write`), a `core-safety` status row with `via=hook-stdin keys=[cwd,file_path,hook_event_name,session_id] {"hook_event_name":"PostFileSave"} session=…`, and "Status files corroborated by a Kiro record: core-safety yes".
2. **Honesty guard (PostFileSave on `.tsx`).** The same, with `packages/app/src/frontend/views/HowItWorks.tsx` (a blank line at the end, then removed). Expected: an `honesty-guard` row with `via=hook-stdin`, corroborated.
3. **Failure report (UserPromptSubmit).** Have the agent create `packages/core/src/__tests__/zz-hook-probe.test.ts` with its file tool, containing `import { it, expect } from "vitest"; it("hook probe", () => { expect(1).toBe(2); });`. The core hook records `FAILED`. Send any message and ask the agent to quote any "HOOK CHECK FAILED" text it was given. Then have it **delete the probe file** and edit any core file again, so the check passes, and confirm that the next prompt reports no failure. Never commit the probe.
4. **Release readiness (PostTaskExec).** Run any spec task from Kiro's task view. Expected: a `release-readiness.json` record and a `release-check` row with `via=hook-stdin {"hook_event_name":"PostTaskExec"}`.

Keep the `evidence.mjs --kiro` output. Only after that may a row in the table above say `via=hook-stdin`. Until then, this page is the evidence of record.

## Safety properties of the hooks (tested in `hook-runner.test.ts`)
- **No loops.** Hooks write only `.kiro/hooks/state/*.json`, which no matcher covers (tested), and Kiro fires `PostFileSave` only for its agent's own file writes, never for files a hook process writes.
- **Fails visibly.** A failing check exits non-zero and records `FAILED` with the last 25 output lines. The next prompt's report shows it, and a later pass clears it.
- **Cannot pass by being killed.** `RUNNING` is written before the command starts, and it replaces any earlier result for that check. SIGTERM (which Kiro sends at timeout), SIGINT or SIGHUP records `INTERRUPTED` with the signal. So does a check that is itself ended by a signal. A run killed outright (SIGKILL) stays `RUNNING`, reported as still running and then as `INCOMPLETE` once stale, never as passed. A status file that cannot be read is reported as `UNREADABLE`, not passed.
  - **Fixed on 4 Dec 2026** after the Node 22 CI run of the first pull request. The signal handlers used to be installed only after the check was spawned. A SIGTERM arriving just after `RUNNING` was written therefore killed the runner with Node's default action and left `RUNNING`. They are now installed first. A Linux-only test sends SIGTERM while the runner is still in its stdin read (detected through `/proc`) and checks that the run is `INTERRUPTED` and the check never ran. These are simulations with Kiro-shaped stdin, not IDE evidence.
  - **The window that remains:** about the first 80 ms, while Node itself starts and before any runner code runs. A signal then leaves no new status at all.
- **Cannot hang on stdin.** The read is bounded at 400 ms. Tested with a stdin that never closes.
- **Privacy.** Only key names, the event-name label and a session-id hash are stored. File paths, prompts, spec and task names are never stored. The check name cannot escape the state directory.
