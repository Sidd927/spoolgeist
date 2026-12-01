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
On the three synthetic layouts, with their real AI-drafted and approved rules, the evaluation ran **26,954 generated attacks** (text slipped onto lines, foreign lines, removed results, garbled values, swapped units, duplicate values, a second patient-ID line, implausible values, look-alike characters):
- **Accepted by Spoolgeist: 0.**
- **"Succeeded" when the same patterns were applied as a search, the way most extractors apply them: 17,115 (63.5%).**
- **Legitimate variants accepted: 9,000 of 9,000** (other values, patients and dates; CRLF and padded transport).

The run is reproducible in about 10 seconds, and CI enforces the zero on every commit. Method and limits: [docs/EVALUATION.md](docs/EVALUATION.md). All data is synthetic, so this says nothing about real printouts.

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

Older links (`#/process?r=…`, `#/onboard`, `#/rules`, `#/about`) still work and redirect to the new screens.

## How it works
```
packages/core   pure TypeScript, no I/O
  engine.ts            processReport: full-line RE2 matching, line accounting, fail-closed
  expression-runner.ts re2js wrapper: linear time; no backreferences or lookarounds
  rule-hash.ts         canonical JSON + SHA-256 (same result in Node and the browser)
  decimal.ts           exact decimal handling (no floats)
  validation-gate.ts   baseline BL-01..08 + layout-specific mutations
  rule-lifecycle.ts    draft → validated → active (typed name) → revoked / invalidated
  rule-proposal.ts     parses UNTRUSTED model output
  onboarding-prompt.ts the exact prompt sent to the model (versioned, hashed)
packages/app    React SPA (Greenbar design system); demo data and recordings
scripts/        record-drafts.ts (real model call), gate-recording.ts
.kiro/          Kiro spec: requirements, design, task plan
```
The engine produces exactly one of four states:
- **accepted:** every line is explained and every value is plausible;
- **refusal:** an unexplained line, a tampered value, a unit change or a missing measurement;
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
- **What the gate checks:** a fixed suite of synthetic mutations. It does not prove a rule correct. Fields a rule declares variable (IDs, dates, reference ranges) accept any value of their shape.
- **The hosted demo:** it replays **recorded** real model responses and makes no live AI calls. Two layouts are pre-approved by a clearly labelled demo seed. State lives in your browser's `localStorage`.
- **Time limits:** the per-report time budget is checked between lines, not pre-emptively. The real bound is RE2's linear-time matching plus the input-size limits.
- **Input format:** plain-text printouts only. Real print streams (PCL/PostScript, code pages, RAW port 9100 capture) are out of scope for this build.

More detail: [docs/DECISIONS.md](docs/DECISIONS.md), [docs/EXECUTION_TRACKER.md](docs/EXECUTION_TRACKER.md).

## How it was built
- **Kiro** produced the spec in `/.kiro` and the first implementation tasks.
- When the Kiro credits ran out, development continued with **Claude Code**.
- Claude Code's commits name it in their messages. Kiro's task commits (Tasks 1, 2, 3.1 and 4.1) match the execution history Kiro wrote to `.kiro/specs/golden-path-application/tasks.meta.json`. See [PRIOR_WORK.md](PRIOR_WORK.md).

## Licence
MIT.
