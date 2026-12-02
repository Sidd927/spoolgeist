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
