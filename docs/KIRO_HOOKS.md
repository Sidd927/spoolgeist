# Kiro engineering hooks (K2)

Created in Kiro, Kiroween 2026, from the documented v1 hook schema
(triggers, matchers, command actions). Four hooks live in `.kiro/hooks/`:

| Hook | File | Trigger | Matcher | Action |
|---|---|---|---|---|
| Core safety regression check | `core-safety-regression.json` | PostFileSave | `packages/core/src/.*\.ts$` | `node scripts/hooks/runner.mjs core-safety npx vitest run packages/core` |
| Frontend honesty guard | `frontend-honesty-guard.json` | PostFileSave | `packages/app/src/frontend/.*\.tsx$` | runs `copy.test.ts` + `naive.test.ts` (live-AI claims, synthetic-data wording, accepted/refused honesty) |
| Release readiness check | `release-readiness.json` | PostTaskExec | — | `npm run release-check` = typecheck + full tests + production build + `npm audit --audit-level=high` |
| Pending hook-failure report | `pending-failure-report.json` | UserPromptSubmit | — | prints FAILED check summaries so the agent sees them before acting |

## Why the two-stage design
Command-hook stdout is only forwarded to the agent for
SessionStart/UserPromptSubmit/PreToolUse triggers. A PostFileSave hook's
result is therefore written to `.kiro/hooks/state/<check>.json`
(gitignored runtime data), and the UserPromptSubmit hook reports any
FAILURES — full vitest output — on the next prompt. Passing checks are
summarised in one line. Nothing is auto-run repeatedly; each hook fires
once per triggering event.

## Verification performed (2 Dec 2026, in Kiro)
- Hook A command: `npx vitest run packages/core` — all core tests pass, status file written, hook exit 0.
- Hook B command: copy + naive honesty tests pass, status file written, hook exit 0.
- Failure path: a deliberately failing test produced hook exit 1, a
  FAILED status file, and the UserPromptSubmit report printed the vitest
  failure detail (assertion, file, line) — the failure is visible to the
  agent, not silent.
- Hook C: `npm run release-check` ran typecheck, 191 tests, production
  build (vite assets emitted) and audit (0 vulnerabilities); passed.

The runner (`scripts/hooks/runner.mjs`) resolves the repo root from its
own path, so hooks work regardless of the shell's working directory.

## Verification status: what has and has not been observed (2 Dec 2026)
| Behaviour | Status | Evidence |
|---|---|---|
| The four hook files are valid and name real commands | verified | JSON parsed; commands run |
| Each command, through the runner, exits with the command's code, records `passed`/`FAILED`, and keeps a failure tail | verified | `hook-runner.test.ts` (11 tests; swallowing the exit code and an unbounded stdin read were each mutation-checked) |
| The reporter prints a failed check's detail and clears it when the check later passes | verified (reporter in isolation) | same tests |
| A runner can tell a Kiro-fired run (`via=hook-stdin`) from a hand run (`via=direct`) | verified (simulated stdin) | same tests. **A real Kiro stdin payload has not been seen**, so the key names it carries are unknown. |
| `PostTaskExec` fires when a task is completed through Kiro's task tooling | **circumstantial, not conclusive** | `release-check.json` was last written (06:55:20Z) at the moment the final spec task was completed, and no manual `release-check` run was made after the earlier checkpoint. The runner of that time did not record provenance. |
| `PostFileSave` fires on a save in the editor | **not observed** | `core-safety.json` stayed at the last hand-run time through many agent edits. Edits written by an agent's shell or file tools do not behave like a user's editor save. |
| `UserPromptSubmit` output reaches the agent | **not observed** | Status files existed throughout, yet no "Hooks: N check(s) passed" text ever appeared in the agent's context. The forwarding may not be active in this harness. |
| The honesty hook tests a fresh core | verified (by design change D28) | it runs `npm run test:honesty` |

### Per-hook evidence (observed only)
| Hook | Configuration verified | IDE triggered | Success path | Failure path |
|---|---|---|---|---|
| Core safety regression check (PostFileSave, core `.ts`) | yes: JSON valid, matcher and command run | **not observed** (no `via=hook-stdin` row) | yes, through the runner by hand (`via=direct`; core suite passes) | yes, by hand: a deliberately failing test gave exit 1 and a FAILED status with detail |
| Frontend honesty guard (PostFileSave, frontend `.tsx`) | yes | **not observed** | yes, through the runner by hand (2 Dec 2026) | yes, by hand (2 Dec 2026): a banned phrase injected into a rendered string in `HowItWorks.tsx` made `copy.test.ts` fail, runner exit 1, `FAILED` recorded; change reverted, tree clean. An unrendered export did **not** trip it, because the tests check rendered output only |
| Pending hook-failure report (UserPromptSubmit) | yes | **not observed**: no hook text has ever reached the agent's context | yes, reporter tested in isolation | yes, reporter prints a failure and clears it on a later pass (isolation tests only) |
| Release readiness check (PostTaskExec) | yes | **circumstantial only** (a `release-check` write coincided with a task completion; that runner did not record provenance) | yes, by hand: typecheck, tests, build, audit | not exercised end to end |

Nothing in this table claims an IDE-fired run. Update the "IDE triggered" column only after `node scripts/hooks/evidence.mjs` shows `via=hook-stdin` for that hook.

### How to verify the three unobserved behaviours in the IDE (action A8)
Do these in the Kiro editor yourself. Nothing here is committed.
1. **PostFileSave, harmless.** Open `packages/core/src/index.ts`, add a blank line at the end, save (⌘S). Wait about 15 seconds. Run `node scripts/hooks/evidence.mjs`. Expected: a `core-safety` row with a new time and `via=hook-stdin keys=[…]`. If it shows `via=direct` or the time did not change, the hook did not fire from the editor. Undo the edit and save again.
2. **UserPromptSubmit failure report, real.** Create `packages/core/src/__tests__/zz-hook-probe.test.ts` containing `import { it, expect } from "vitest"; it("hook probe", () => { expect(1).toBe(2); });` and save. The core hook should run and record `FAILED`. Then send any message to the agent in chat, for example "what did the hook report?". Expected: the agent sees "HOOK CHECK FAILED: core-safety" with the vitest output. Then **delete the probe file**, save any core file again so the check re-runs and passes, and send one more message to confirm the failure is gone. Do not commit the probe file.
3. **PostTaskExec.** Mark any spec task complete from Kiro's task view and run `node scripts/hooks/evidence.mjs`. Expected: `release-check` with a new time and `via=hook-stdin`.
Keep a screenshot or a short recording, and the output of `node scripts/hooks/evidence.mjs`. Report any row that stays `via=direct`; do not claim a hook that did not fire.

## Closeout check (2 Dec 2026, 15:10 IST)
- `node scripts/hooks/evidence.mjs` still shows **no `via=hook-stdin` row**. No hook has been observed firing from the Kiro IDE.
- The four hook files match Kiro's documented `version: v1` format (trigger, optional matcher, `command` action). A configuration error is therefore not the evident cause; the hooks simply have not been exercised by a user editor save, prompt or task completion in a way we have observed.
- Kiro's own logs for this session and the 27 Nov session (`~/Library/Application Support/Kiro/logs`) contain **no hook-subsystem lines at all**, whether hooks fired or not. They cannot confirm or deny a firing, so they are not evidence either way.
- Do not describe the hooks as "firing in the IDE" until a `via=hook-stdin` row exists. Until then they are **configured, command-verified and failure-path-tested by hand**.

