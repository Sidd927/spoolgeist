# Prior work disclosure

This application was started with **Kiro** during the Kiroween 2026 Submission Period. It builds on earlier work by the same entrant, also created during the Submission Period (21–22 Nov 2026), **with a different AI coding assistant (Claude Code)**.

**Research and validation repository:** https://github.com/Sidd927/kiroween-2026, branch `poc/spoolgeist-validation`. Contents:
- idea research;
- a technical proof of concept;
- a hardened reference engine (v4);
- synthetic generators;
- a sealed evaluation, adversarial test sets, mutation testing and FHIR validation reports.

**How it is used here:** as **reference material only**. No code from the research repository has been copied into this application (see the list below). Its sealed test split was **not** used as an oracle for this application; the tests here are the application's own.

**This repository's initial files** (LICENSE via GitHub; the README stub, this file and `.gitignore`) were created with Claude Code on 22 Nov 2026.

**Copied verbatim from the research repository** (kept exact as work proceeds):
- _none yet_

## Development log: which tool produced what

The commit history is the authoritative record. It has not been rewritten. Claude Code's commits name it in their messages. Kiro's task commits (`9a3a3b4`, `51c4b99`, `965f6b9`, `10ce40a`) are titled by task. Each one is matched by an entry in the execution history Kiro wrote to `.kiro/specs/golden-path-application/tasks.meta.json`, timestamped within about two minutes before the commit.

| Dates | Tool | Work |
|---|---|---|
| 22 Nov 2026 | Claude Code | Repository stub files (README, this file, `.gitignore`). |
| 27–28 Nov 2026 | **Kiro** | Spec `golden-path-application`: requirements, design and a 34-task plan (`/.kiro`). Tasks 1 (scaffold), 2 (types), 3.1 (RE2 expression runner, with fast-check property tests for Properties 11 and 12, which Kiro recorded as passed in `tasks.meta.json`) and 4.1 (layout detector, with its unit tests). A draft of task 5.1 (extraction engine), committed **unmodified** as `5021208`. |
| 28 Nov 2026 onwards | **Claude Code** | Kiro's monthly credits were exhausted (50/50) and an extra-credit request was pending, so development continued in Claude Code. Its work: safety fixes to the Kiro engine draft, the rule lifecycle, the validation gate, the proposal parser, the onboarding prompt, the synthetic demo data, recorded AI drafts, the frontend, tests, docs and deployment. Each decision that departs from the Kiro design is in [docs/DECISIONS.md](docs/DECISIONS.md); task-by-task status is in [docs/EXECUTION_TRACKER.md](docs/EXECUTION_TRACKER.md). |
| 1 Dec 2026 | **Claude Code** | Product-experience redesign (overview, guided demo, workspace), two engine safety fixes found by probing (template-line variation goes to review; documented ingestion normalisation), the adversarial evaluation (docs/EVALUATION.md), and the RAW/9100 print listener (packages/capture). Strategy documents: docs/WINNING_PLAYBOOK.md, docs/KIRO_RESUMPTION_PLAN.md. **None of this was done in Kiro.** |
| 2 Dec 2026 | **Kiro** | Executed in a Kiro session by the Kiro agent and its spec-task-execution sub-agent, after the credit grant was redeemed:<br>- **Steering:** five files in `.kiro/steering/` (`d157905`).<br>- **Hooks:** four hooks in `.kiro/hooks/`, a runner and a reporter (`c70e0a1`, [docs/KIRO_HOOKS.md](docs/KIRO_HOOKS.md)).<br>- **Spec `ai-repair-loop`:** requirements, design and tasks (`e82ab03`).<br>- **Implementation of that spec:** the pure repair core (`22afdd4`), the orchestrator, CLI and adversarial tests (`1666b6b`), the first live repair run (`076f839`) and the change-summary probe (`2b9583d`). See [docs/AI_REPAIR_LOOP.md](docs/AI_REPAIR_LOOP.md).<br>- Claude Code did not write or edit these files. |
| 2 Dec 2026 (later) | **Kiro** | A release-hardening audit of that work, in the same Kiro session: a unit-enforcement defect found and fixed in the validation gate, a git-free protected-file guard, script typechecking, hook provenance recording, recording-privacy safeguards, and a regression fix to provider-failure diagnostics. Decisions D24–D34 in [docs/DECISIONS.md](docs/DECISIONS.md). (This row originally said hook firing inside the IDE was not observed. On 3 Dec, Kiro's own session records were found to show two of the hooks firing 47 times that day; see [docs/KIRO_HOOKS.md](docs/KIRO_HOOKS.md).) |
| 2 Dec 2026 (final integration) | **Kiro** | In the same Kiro session: a human review-and-approval CLI for repaired drafts (`30f3fdb`; typed confirmations, hash-bound, audit file; D35–D37), a 71-test numeric and unit contract table (`4f1937b`), privacy allowlist and no-echo tests and a separate CI audit job (`c128d9d`), and a per-hook evidence table (`f85e71b`). Verified in a fresh depth-1 clone under Node 22: typecheck, 1,117 tests passing and 1 skipped, build, `npm audit` 0 vulnerabilities, evaluation byte-identical. **Claude Code wrote none of these.** |
| 2 Dec 2026 (closeout) | **Kiro** | Judge guide, a rewritten video script, CI changes (runtime-audit gate on deploy, evaluation-drift check), a clearer replay header, and the closeout verification recorded in [docs/EXECUTION_TRACKER.md](docs/EXECUTION_TRACKER.md). |
| 3 Dec 2026 | **Claude Code** | An engineering-hardening pass (decisions D45–D51; commits named "Claude Code:"). Probing found that truncated printouts were accepted and that the gate could be passed by an over-broad `ignore` pattern; both were fixed. Also: lifecycle evidence and stale-review fixes, print-listener failure isolation and limits, independent evaluation streams plus a truncation class, a change-summary warning, and removal of unused dependencies. It also investigated how Kiro 1.5.49 runs hooks, read Kiro's own session records for hook evidence ([docs/KIRO_HOOKS.md](docs/KIRO_HOOKS.md)), and hardened the hook runner and evidence tool. Claude Code edited four files Kiro wrote: the hook runner, reporter and evidence tool (`scripts/hooks/`), and `repair-change.ts` (one new warning). It also added `timeout` values to the four Kiro hook files. Kiro's specs, steering and task records were not touched. |

No Kiro activity, artefacts or logs have been fabricated. Kiro's spec files and task checkboxes are left exactly as Kiro produced them.

**The live repair run (2 Dec 2026)** called `claude-sonnet-5-5` through the `claude` CLI. That model is the product's AI provider, as with the recorded drafts. It is not the tool that wrote the code. One unrecorded live call was made by accident during development (nothing written or approved); it is why a real call now needs an explicit `--live`.

**AI used inside the product:** the demo's rule drafts are real responses from `claude-sonnet-5-5`, captured through the Claude Code CLI (`claude -p`, no tools) on 28 Nov 2026 with `scripts/record-drafts.ts`. They are stored unedited, together with the prompt and its SHA-256.
