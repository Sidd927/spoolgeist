# Kiro resumption plan (work that must happen *in Kiro*, by you)

**Why:** "Technological Implementation: How thoroughly and skillfully does the project use Kiro? … Was a variety of Kiro tools used impactfully? Does the project show a deep understanding of Kiro features? Was there experimentation?" [Official Rules, 20%]. Stage One is pass/fail on "reasonably applies the required tools".

**Today, `/.kiro` contains:**
- one spec (`golden-path-application`: requirements, design, 34 tasks);
- Kiro's execution history for tasks 1, 2, 3.1 and 4.1;
- a property-based test run for Properties 11 and 12.

## Status (2 Dec 2026): K1, K2 and K3 done in Kiro
- **K1 steering:** five files in `.kiro/steering/` (`d157905`).
- **K2 hooks:** four hooks in `.kiro/hooks/` (`c70e0a1`, [KIRO_HOOKS.md](KIRO_HOOKS.md)). Their commands were verified by running them directly, including a deliberate failure path. **Their firing inside the Kiro IDE was not observed**, so capture a screenshot or recording before claiming it (USER_ACTIONS A8).
- **K3 spec `ai-repair-loop`:** requirements, design and tasks (`e82ab03`), implemented task by task (`22afdd4`, `1666b6b`, `076f839`, `2b9583d`). Tasks 1–13 and 15 are done; **task 14 (in-app replay panel) was not built**. See [AI_REPAIR_LOOP.md](AI_REPAIR_LOOP.md).
- **K4 MCP and powers:** not used. Nothing is claimed.

**Integrity rules:**
- Everything below is done **in Kiro**: IDE, CLI or Web.
- Commit what Kiro produces as it produces it, with messages that say "Kiro".
- Claude Code does not create files under `/.kiro`, and does not edit Kiro's outputs to make them look more complete.
- The write-up describes exactly what Kiro did, and what Claude Code did.

**Ordered by score impact per credit.**

## K1. Steering (about 30 min, low credits)
Ask Kiro to generate steering from the repository. The command palette has "Kiro: Generate steering docs", or you can create files under `.kiro/steering/`. Give it the existing inputs as context: `kiroween-2026/project-transition/kiro-bootstrap/STEERING_INPUTS.md` (product, tech, structure, safety). Keep what Kiro writes and refine it in Kiro.

**Evidence for the write-up:** how steering changed Kiro's answers. For example, the safety steering ("never weaken a validator to make a test pass") applied to a later task.

## K2. Agent hooks (about 30–45 min)
Create 2–3 hooks in Kiro's hook UI that do real work on this repository:
1. **On save of `packages/core/src/**/*.ts`:** run `npx vitest run packages/core` and summarise failures.
2. **On save of `packages/app/src/frontend/**/*.tsx`:** run the honesty copy tests (`copy.test.ts`, `naive.test.ts`) so no screen can claim a live AI path that doesn't exist.
3. **Manual hook "Release check":** typecheck, test, build, and report.

**Evidence:** the hook files in `.kiro/hooks/`, plus a screenshot or recording of one firing.

## K3. A spec for a real capability (1–3 h, most credits)
Use Kiro's spec workflow (requirements, then design, then tasks) for a feature *not yet built*, and let Kiro implement at least some tasks. Best candidate, coordinated so Claude Code does not build it in parallel:
- **"Gate feedback repair loop" (G7 in WINNING_PLAYBOOK.md):** when the gate fails a draft, re-prompt the model with the failing cases (`buildDraftPrompt` already accepts `gateFeedback`). Bound it to N attempts and never auto-approve. It has a natural PBT angle: "no repaired rule is ever approved without passing the gate".

If you prefer, use Kiro for "Hash-chained audit log" (P3) instead.

**Tell Claude Code which one you pick**, so it stays off that feature.

## K4. MCP or powers (optional, if time)
If you use an MCP server in Kiro (for example a Playwright MCP to screenshot the UI after changes, or GitHub MCP), record what it did. Only claim what you actually used.

## K5. The write-up section
After K1–K3, answer each Devpost bullet (IDE/CLI/Web/Crew, custom agents, hooks, spec-driven, steering, MCP, PBT, powers) with what actually happened. A truthful draft of the "before credits ran out" part is in docs/SUBMISSION_DRAFT.md.
