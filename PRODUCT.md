# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two audiences carry equal weight. Each surface serves one of them first, and a surface brief should say which.

- **Evaluators (Kiroween 2026 judges and other sceptical technical visitors).** They arrive at the hosted demo with no developer present and about three minutes to spare. Their job is to grasp the idea in about 30 seconds, then try to break it: tamper with a printout, loosen a rule, check that the claims hold. They are served first by the overview (`/`) and the guided demo.
- **Verification operators (laboratory and integration staff).** They take results from legacy laboratory systems that can only print, and they need to know whether each printout can be trusted as structured data. Their jobs: work through a print queue, see why a report was refused, teach a new layout, and approve a rule under their own name. They are served first by the workspace (queue, job view, Layouts, Teach).

## Product Purpose

Spoolgeist is a verification layer for legacy laboratory systems whose only output is a printout. An AI drafts an extraction rule **once** for each unfamiliar print layout. The rule has to survive an adversarial validation gate and then be approved by a named person, and the approval is bound to the rule's exact SHA-256 content hash. After that, every printout of that layout is processed deterministically with **zero AI calls**. If any line is not fully explained by the rule, the whole report is refused and that line is shown. It is never silently dropped.

Success means a person can tell, for any printout, exactly what was released, what was withheld, and why. And it means no tampered printout is ever accepted.

Tagline: **AI may propose. Deterministic systems verify. Humans approve. Unexplained data remains visible.**

## Positioning

Other extractors, whether OCR, LLM or template-based, search a printout for values. They can return `13.5` from `HEMOGLOBIN … 13.5 g/dL … HIV REACTIVE` and report success. Spoolgeist accounts for every line instead: each one is extracted, ignored with a reason, or unexplained, and an unexplained line refuses the whole report. AI rule drafting and print capture already exist as commercial products. The difference here is the combination: the "every line explained, or refuse" contract enforced in code, an adversarial gate a visitor can watch catch a weakened rule, hash-bound human approval, and zero-AI repeat processing. It is demonstrated live by running the same approved rule both ways.

## Operating Context

- **Hosted demo:** a static site on GitHub Pages (https://sidd927.github.io/spoolgeist/). The engine runs in the browser, state lives in `localStorage`, and AI drafts are **replays of recorded real model responses**, with no live AI calls. Two layouts are pre-approved by a clearly labelled demo seed. Layouts → "Reset demo" restores the starting state.
- **Print capture:** a local RAW/AppSocket listener on TCP 9100 (`npm run capture`) receives jobs from legacy systems or a generic text-only printer driver, stores raw bytes under their SHA-256, decodes strictly and checks each job against exported approved rules.
- **AI repair loop and review:** CLI-only (`scripts/repair-draft.ts`, `scripts/review-repair.ts`). The browser demo stays replay-only.
- **Trust ritual:** draft → gate → typed-name approval → in use. Any edit voids the approval and forces re-validation and re-approval.
- **Judging window:** submissions close 4 Dec 2026, 2:00 PM PT. Judging runs until 29 Jan 2027, so `main` and the live site must stay working and unbroken throughout.

## Capabilities and Constraints

**The trust model is non-negotiable, in this order:**
1. AI output is untrusted proposal material, never a processing engine.
2. Passing the gate is necessary but never sufficient. A named person must approve the exact rule version.
3. An approval is bound to the content hash. Any change voids it.
4. Processing after approval is a pure function of (report, rule): no AI, no network, no wall clock, no randomness.
5. Every input line is accounted for as extracted, ignored with a reason, or unexplained. Unexplained or suspicious content blocks acceptance.
6. A partial extraction is never presented as complete.

**Engine verdicts (exactly four):**
- **accepted:** every line is explained and every value is plausible.
- **refusal:** an unexplained line, a tampered value, a unit change, a missing measurement or required line, or a slot value that was not approved.
- **review:** a duplicate or implausible value that a person must decide. Review items cannot be resolved in the UI yet, and the UI says so rather than offering a fake action.
- **layout-mismatch:** no active rule recognises the printout.

**Terminology used in the product:** layout, rule (versioned), line template, slot, field declaration, line role, gate, mutation, approval, print queue / job, "What was checked", provenance, "AI calls: 0".

**Current constraints:**
- Rules are line templates: literal text plus typed slots, with no alternatives, wildcards or optional parts in a pattern.
- What may vary in a line is decided by a person. Each variable slot is fixed to its sampled value unless the person declares a narrow type for it.
- Optional lines and measurements stay required until a person confirms them.
- Captured printouts are immutable. "Edit a copy" creates a new job.
- Approval is an acknowledgement label, not authentication, and the rule store is not signed.
- Only plain-text printouts are supported. Printer languages are refused, not interpreted.

**Scope:** the current scope is three synthetic layouts, at most 12 measurements each, with no auth, dashboards or enterprise features. That is where the product stands today, not a permanent limit. Development is meant to continue after judging. *Open decision:* what expands first after judging (more layouts, real deployments, resolving review items in the UI, authentication) is not yet decided.

## Brand Commitments

- **Name:** Spoolgeist (a print-spool ghost). The project is a Kiroween 2026 entry in the Resurrection category: it brings the printer port back to life.
- **Voice:** plain, exact and honest. Copy states limits verbatim (recorded drafts, synthetic data, what the gate does not prove). Copy never claims clinical validation, proof of safety or real-world accuracy, and never softens a refusal. Copy in `packages/app/src/frontend` is guarded by the frontend honesty check (`npm run test:honesty`).
- **The ghost is earned, not decorative.** It marks an unexplained line and nothing else. Mascots and joke treatment on safety controls were removed (UX audit A13), and that removal stands.

## Evidence on Hand

- **Synthetic printouts:** `examples/printouts/` (CBC, BMP and lipid layouts: clean, tampered, truncated, implausible, unit-swapped and unknown variants). Seeded rules: `examples/demo-rules.json`.
- **Recorded real model responses:** `packages/app/src/frontend/demo/recordings/` (drafts by `claude-sonnet-5-5`, with prompt hashes, and the recorded CBC repair).
- **Measured evaluation** ([docs/EVALUATION.md](docs/EVALUATION.md)): 29,944 generated attacks, none accepted by Spoolgeist (23,674 refused, 6,270 sent for review). The same patterns used as a search "succeeded" on 20,134 (67.2%). 9,000 of 9,000 legitimate variants were accepted. CI enforces the zero on every commit. The figures are synthetic and stress anticipated failures only.
- **Engineering record:** [docs/DECISIONS.md](docs/DECISIONS.md) (D1–D63), [docs/SECURITY.md](docs/SECURITY.md), [docs/UX_AUDIT_AND_DIRECTION.md](docs/UX_AUDIT_AND_DIRECTION.md), [docs/JUDGE_GUIDE.md](docs/JUDGE_GUIDE.md), [PRIOR_WORK.md](PRIOR_WORK.md).
- **Absent, and never to be fabricated:** real patient data, customers, users, testimonials, clinical validation, regulatory status, real-world accuracy figures, pricing and deployments.

## Product Principles

1. **Refusal is the feature.** A refused printout with its offending line visible is a success to make clear, not a failure mode to soften.
2. **Show the checks, not a badge.** Trust is shown as evidence the visitor can inspect: the ordered checks the engine actually ran, the source characters behind each value, the gate cases. A claim is never a stand-in for that evidence.
3. **Demonstrate, don't decorate.** The core idea must be graspable in about 30 seconds through the real engine on real synthetic printouts, never through mockups or simulations. Motion only replays decisions that have already been made.
4. **Honesty over impressiveness.** State what runs live, what is recorded, what is seeded and what is not built. Every limitation stays visible.
5. **Human meaning first, machine detail on demand.** Rules read as sentences before patterns. Hashes, regex and case IDs sit behind disclosure.

## Accessibility & Inclusion

- No state is carried by colour alone. A state always has an icon, a shape and a word as well.
- The theme follows the system setting.
- Reduced-motion users see results immediately, with no replay.
- Result changes are announced through a polite status region rather than by re-reading the whole panel.
- Printout gutter glyphs are hidden from assistive technology, and each line's label carries its meaning.
- Keyboard users can select results from the table, which highlights the same line.
- The last recorded axe-core run (1 Dec 2026) found no violations. That level should be kept.
- *Open:* the formal conformance target (for example WCAG 2.1 AA) has not been stated.
