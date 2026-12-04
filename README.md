# Spoolgeist

**AI may propose. Deterministic systems verify. Humans approve. Unexplained data remains visible.**

Old hospital systems can often only *print* their results. Spoolgeist reads those printouts:
1. For an unfamiliar layout, an AI drafts a parsing rule **once**.
2. The rule must survive an adversarial validation gate, then a named human's approval bound to its exact content hash.
3. From then on, every report of that layout is parsed **deterministically, with zero AI calls**.
4. Any line the rule cannot fully explain refuses the whole report, and the line is shown. It is never silently dropped.

> **Synthetic data only.** Spoolgeist is a Kiroween 2026 prototype (Resurrection category). It is not a medical device, is not clinically validated, and must not be used with real patient data.

**Live demo:** https://sidd927.github.io/spoolgeist/ (static, runs entirely in your browser)

## Measured, not just claimed
On the three synthetic layouts, with their real AI-drafted and approved rules, the evaluation ran **29,944 generated attacks** (text slipped onto lines, foreign lines, removed results, garbled values, swapped units, duplicate values, a second patient-ID line, implausible values, look-alike characters, printouts cut off after their results):
- **Accepted by Spoolgeist: 0.** The rest were refused (23,674) or sent to a person for review (6,270: duplicate results, a second identity line, implausible values).
- **"Succeeded" when the same patterns were applied as a search, the way most extractors apply them: 20,134 (67.2%).**
- **Legitimate variants accepted: 9,000 of 9,000** (other values, patients and dates; CRLF and padded transport).

The evaluation has also caught real defects, and its own flaws. The "cut off after the results" class was added on 3 Dec 2026, and the engine of that date **accepted all 3,000** of its variants. The engine was fixed (header and footer lines are now required), and the figures above are after the fix. On 4 Dec the benign class itself was corrected: it had counted printouts dated 4257-21-75 as "legitimate". It now varies only what a person declared variable, with real dates and times. The history is in the report.

The run is reproducible in about 10 seconds, and CI enforces the zero on every commit. Method and limits: [docs/EVALUATION.md](docs/EVALUATION.md). Most attack classes mirror mutations the gate itself tries, so this is a stress test of anticipated failures, not proof against unanticipated ones. All data is synthetic, so this says nothing about real printouts.

> **Judges:** start with [docs/JUDGE_GUIDE.md](docs/JUDGE_GUIDE.md). It separates what runs in the browser, what runs locally, what is recorded or replayed, and what is not built.

## What to try (3 minutes)
1. **Overview.** The first screen runs the same approved rule two ways on a tampered synthetic printout: a search-based extractor "succeeds" with 13.5, while Spoolgeist refuses and marks line 9. Switch between "As printed", "Two words added" and "Write your own" (try `13,5` or `1.35`).
2. **Further down the overview, "Loosen one pattern".** The real validation gate runs in your browser on the recorded AI draft. One red cell shows the exact attack the loosened pattern lets through.
3. **"Take the 3-minute guided demo".** Five stops through the real workspace:
   - a refused printout;
   - a clean one, with provenance;
   - an unfamiliar layout;
   - teaching it (recorded AI draft, gate, your approval);
   - the next patient read with 0 AI calls.
4. **Workspace.** The print queue: every synthetic printout is checked live against the rules in use. Open one to see the annotated printout, "What was checked", and a replay of the order of decisions.

## Print to it: the printer port, resurrected
Legacy systems print to network printers over RAW/AppSocket, TCP port 9100. Spoolgeist's capture listener speaks that protocol locally:
- It keeps each job's raw bytes under their SHA-256.
- It decodes strictly, with no encoding guessing.
- It normalises only line endings and padding, and reports what it changed.
- It checks each job with the approved rules. It never calls an AI.

```bash
npm ci && npm run capture
```
```bash
nc 127.0.0.1 9100 < examples/printouts/cbc-whisper.txt
```
```
job 1  882 bytes  sha256 8cf2f1a20953
  layout: Complete Blood Count (LABSYS/370 LAB-CBC-01), rule v1
  REFUSED: 1 of 15 lines not explained; nothing released
    line 9: unexplained  "HEMOGLOBIN (HGB)          13.5   g/dL        12.0 - 17.5  HIV REACTIVE"
    not verified: Hemoglobin (missing-measurement)
  AI calls: 0
```

**Notes:**
- **Printing from a real app:** you can add a printer of type "AppSocket/HP JetDirect" at `127.0.0.1:9100` with a generic text-only driver.
- **Rules:** `examples/demo-rules.json` holds the app's two seeded rules. Use **Layouts → Export rules for the print listener** to include rules you approved yourself, then pass `--rules spoolgeist-rules.json`.
- **Quarantine:** oversized, idle-timed-out, over-deadline (60 s in total) and non-UTF-8 jobs are quarantined, never half-processed. A job that fails during processing is quarantined, and the listener keeps serving. Concurrent connections are capped (16), and a stored rule that does not re-parse exactly is not used.
- **Limits:** RAW has no acknowledgement, so "received" means the sender closed normally. Printer languages (PCL/PostScript escape codes) are refused, not interpreted.

Older links (`#/process?r=…`, `#/onboard`, `#/rules`, `#/about`) still work and redirect to the new screens.

## AI repair loop (CLI)
When an AI-drafted rule fails the gate, a bounded loop can feed the failing cases back to the model and challenge the corrected draft with the **complete** gate again. The model can never approve its own rule: a passing repair is a validated draft that still needs a named human.
```bash
npm run build -w packages/core
node scripts/repair-draft.ts cbc --mock-provider canned.json --out-dir /tmp/repair   # replay, no model call
node scripts/repair-draft.ts cbc --live --record                                      # REAL model calls, explicit opt-in
npm run repair:demo                                                                   # replay the recorded live repair: no model, nothing written
npm run review:demo                                                                   # the human review of that repair, shown without approving
```
A validated repair is still only a draft. `scripts/review-repair.ts` is the review-and-approve step: it re-hashes the draft, re-runs the complete gate, shows what changed against both the failed draft and the active rule, and approves only through the real lifecycle after typed confirmations from a terminal. It writes a new rules export and a payload-free audit file, and never overwrites the input. The typed confirmations stop accidental approval; they are not authentication.
A first live run is recorded in `packages/app/src/frontend/demo/recordings/cbc-repair*.json`. It also showed that a repair can pass the gate while being broader than needed, so the CLI prints a change summary with warnings. Guarantees, evidence and limits: [docs/AI_REPAIR_LOOP.md](docs/AI_REPAIR_LOOP.md). The browser demo stays replay-only.

## How it works
```
packages/core   pure TypeScript, no I/O
  engine.ts            processReport: full-line RE2 matching, line accounting, fail-closed
  expression-runner.ts re2js wrapper: linear time; no backreferences or lookarounds
  rule-hash.ts         canonical JSON + SHA-256 (same result in Node and the browser)
  decimal.ts           exact decimal handling (no floats)
  line-template.ts     the line-template grammar, slots, field declarations, line roles
  validation-gate.ts   baseline BL-01..08 + layout-specific mutations + structural checks
  rule-lifecycle.ts    draft → validated → active (typed name) → revoked / invalidated
  rule-proposal.ts     parses UNTRUSTED model output
  onboarding-prompt.ts the exact prompt sent to the model (versioned, hashed)
packages/app    React SPA (Greenbar design system); demo data and recordings
scripts/        record-drafts.ts (real model call), gate-recording.ts
.kiro/          Kiro: two specs (golden-path-application, ai-repair-loop), steering, hooks
```
The engine produces exactly one of four states:
- **accepted:** every line is explained and every value is plausible;
- **refusal:** an unexplained line, a tampered value, a unit change, a missing measurement, a missing required line (a header, footer or patient-identity line, e.g. a printout cut off at its end), or a slot value that is not approved (an impossible date, an undeclared ward);
- **review:** a duplicate or implausible value, which a human must decide;
- **layout-mismatch:** no active rule recognises the printout.

Every result carries `aiCallCount: 0`, a literal type the code cannot set to anything else.

## Run and test
Requires Node 22 or later.
```bash
npm ci
```
```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build && npm run preview -w packages/app
```

## Honest limitations
- **What the gate checks:** a fixed suite of synthetic mutations. It does not prove a rule correct, and no finite test can prove an arbitrary pattern safe. That is why, since 4 Dec 2026, the engine does not run arbitrary patterns: every line pattern must be a **line template** (literal text plus typed slots; no alternatives, wildcards or optional parts), and only the expression generated from the template is executed (D52).
- **What may vary is a person's decision.** Every variable slot of a line (an ID, a date, a ward) is fixed to the value printed in the onboarding sample, unless a named person declares it with a narrow type: a real date, a real time, a code of a given width, a number range, or a list of words. The declarations are hash-bound to the approval, and only the person who made them can approve. Declared slots still vary within their bounds, and every value is shown on its line (D54).
- **The hosted demo:** it replays **recorded** real model responses and makes no live AI calls. Two layouts are pre-approved by a clearly labelled demo seed. State lives in your browser's `localStorage`.
- **Time limits:** the per-report time budget is checked between lines, not pre-emptively. The real bound is RE2's linear-time matching plus the input-size limits.
- **Input format:** plain-text printouts only. The RAW/9100 listener accepts UTF-8/ASCII text; printer languages (PCL/PostScript) and other code pages are refused or quarantined, not interpreted.
- **History of the gate bypass.** On 3 Dec a rule with one extra broad `ignore` pattern was found to pass the complete gate and then accept an injected result line. A first fix (D46) closed absorption of altered lines. A release audit on 4 Dec showed that a pattern the gate never exercises still got through, including a hidden alternative on an optional line. The line-template redesign (D52-D54) removes that class of pattern entirely.
- **Literal text in a rule is trusted,** including optional comment lines. Reviewing it is the approver's job.
- **Optional is a person's decision too.** Every sampled line and every measurement is required. An item the AI draft proposes as optional (a comment line, a measurement) stays required until the reviewer confirms it; a confirmed item that is missing is accepted with a visible note (D60). Approvals record the template-grammar and line-role versions, and an approval made under other versions must be re-reviewed (D59).
- **Approval is not authentication, and the rule store is not signed.** A typed name (an acknowledgement label, not an identity) binds approval, field declarations and optional-item confirmations to their hashes. The SHA-256 hashes and the approved-artifact digest check integrity; they do not authenticate anyone. Anyone who can write the rules file or the browser's `localStorage` can also rewrite the rule, the policy, the hashes, the digest and the approval together.

More detail: [docs/DECISIONS.md](docs/DECISIONS.md), [docs/EXECUTION_TRACKER.md](docs/EXECUTION_TRACKER.md).

## How it was built
- **Kiro** produced the first spec and tasks 1–4.1, and later (2 Dec) steering, four hooks, the `ai-repair-loop` spec with its implementation, a release-hardening audit, and the review-and-approve CLI. Kiro's own session records show two of the hooks firing inside the IDE 47 times on 2 Dec: the core-safety check 17 times, on the agent's writes to core files, and the release check 30 times, after spec tasks. The other two have not been observed firing. Evidence and method: [docs/KIRO_HOOKS.md](docs/KIRO_HOOKS.md). See also [docs/AI_REPAIR_LOOP.md](docs/AI_REPAIR_LOOP.md).
- When the Kiro credits ran out, development continued with **Claude Code**. On 3 Dec, Claude Code ran an engineering-hardening pass: the truncation fix, the first gate fix, lifecycle and print-listener fixes, and the hook investigation (decisions D45–D51). On 4 Dec, after a release audit, it redesigned line classification around line templates, typed slot declarations and line roles (D52–D58), then closed three requirement gaps: human-confirmed optionality, approval-bound grammar and role versions, and a seed migration that can no longer overwrite a visitor's rule (D59–D61).
- Claude Code's commits name it in their messages. Kiro's task commits (Tasks 1, 2, 3.1 and 4.1) match the execution history Kiro wrote to `.kiro/specs/golden-path-application/tasks.meta.json`. See [PRIOR_WORK.md](PRIOR_WORK.md).

## Licence
MIT.
