# Execution tracker

Spec: `.kiro/specs/golden-path-application/tasks.md` (Kiro; checkboxes are left as Kiro set them). This tracker shows who produced each part.

**Legend:**
- **K** — produced in Kiro.
- **K→C** — Kiro draft, fixed by Claude Code.
- **C** — Claude Code (Kiro credits exhausted, 28 Nov 2026).

| Kiro task | Status | By | Where / commit |
|---|---|---|---|
| Spec (requirements, design, tasks) | done | K | `e60ca3d` |
| 1 Scaffold monorepo | done | K | `9a3a3b4` |
| 2 Shared types | done; extended (D1, D3, D5) | K→C | `51c4b99`, `63d11f0` |
| 3 ExpressionRunner | done; `runFullMatch` added | K→C | `965f6b9`, `63d11f0` |
| 4 LayoutDetector | done | K | `10ce40a` |
| 5 ExtractionEngine | Kiro draft committed unmodified, then fixed | K→C | `5021208`, `63d11f0`, `3747b42` |
| 6 Engine property tests (P1–P4, P9) | done (+P5, adversarial) | C | `63d11f0` |
| 8 RuleStore | replaced by browser state + integrity re-check on load (D8) | C | `21a4b1c` |
| 9 RuleLifecycle | done | C | `3747b42` |
| 10 Lifecycle properties (P6–P8, P10) | done | C | `3747b42` |
| 11–12 Baseline suite and ValidationGate | done (BL-01…08 + mutations) | C | `3747b42` |
| 14, 17 Hono API | not needed for the hosted demo (D8); optional local server pending | — | — |
| 15 AiProviderClient | recorded via `scripts/record-drafts.ts`; live client pending | C | `21a4b1c` |
| 16, 30 Demo recordings, seed, synthetic data | done | C | `21a4b1c` |
| 18 Onboarding flow integration tests | done (`demo.test.ts`) | C | `21a4b1c` |
| 20–29 Frontend views, provenance, demo banner | done | C | `fa076b2` |
| 31 Deployment | GitHub Pages via Actions (D8): https://sidd927.github.io/spoolgeist/ | C | `ab11bb3`, run 46139125182 |
| 33–34 Optional FHIR / patient view | not started | — | — |

## Verification log
| Date | Check | Result |
|---|---|---|
| 28 Nov | `npm run typecheck`, client `tsc` | clean |
| 28 Nov | `npx vitest run` | 141 tests passed |
| 28 Nov | Browser check of the local build: golden path, refusal, review, provenance highlight, possession → gate failure, light theme | works; no console errors |
| 28 Nov | CI run 46139125182 on Node 22: typecheck, tests, build, deploy | passed |
| 28 Nov | **Live site** checks:<br>- refusal: line 9 ghost, 1 unexplained, 0 AI calls<br>- lipid onboarding: recorded draft → gate 41/41 → typed-name approval → next patient accepted, 0 AI calls<br>- possession: gate fails `LS-line11-appended`<br>- state persists across a reload<br>- self-hosted fonts load<br>- no console errors | works |
| 1 Dec | **Product-experience redesign** (branch `redesign/product-experience`, local only):<br>- `npm run typecheck` clean; `vitest`: 156 tests pass; production build OK<br>- Playwright on the production build at 1440, 1280, 820 and 390 px, light and dark: queue, accepted, refused, review, unknown, teach flow (draft → gate 41/41 → approval → next patient accepted with 0 AI calls), layouts, careless edit caught by the gate (40/41), evidence, How it works, paste, edit copy, reload persistence<br>- axe-core 4.14 (WCAG 2.0/2.1 A and AA plus best practice): 0 violations in 16 page/theme combinations plus the draft, gate, approval and dialog states<br>- keyboard: logical tab order, visible focus, Enter selects a result, Esc closes dialogs<br>- console: 0 errors, 0 warnings | works; **not deployed** |
| 1 Dec | **Story-led second pass** (same branch, local only):<br>- typecheck clean; vitest: 162 tests pass (6 new: the comparison extractor against the engine on the same rule, and overview honesty)<br>- Playwright on the production build at 1440, 1280, 820 and 390 px, light and dark: overview duel (all three modes plus custom values), gate chapter and loosened pattern, guided demo stops, teach flow with the matrix, job replay (mid-run and Skip/Replay)<br>- axe-core 4.14: 0 violations in 10 new states across both themes<br>- console: 0 errors, 0 warnings | works; **not deployed** |
| 1 Dec | **Strategy and hardening** (local, not deployed):<br>- G1 template-variation review (`44625ae`)<br>- G2 ingestion normalisation (`1fb940e`)<br>- G5 evaluation: 26,954 unsafe, 0 accepted (`361ab78`)<br>- G6 RAW/9100 listener (`6867725`)<br>- 191 tests<br>- clean-checkout CI emulation passed; npm audit 0 | works; see WINNING_PLAYBOOK.md §10 |
