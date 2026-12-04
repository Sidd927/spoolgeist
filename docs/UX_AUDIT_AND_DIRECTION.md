# UX audit and design direction (1 Dec 2026)

**Scope:** the deployed build (`main` at `5cad312`), inspected in a real browser at 1440×900 and 390×844.

**How:** each journey was walked as a first-time user: refused, accepted, onboarding through the gate, rules, and mobile. Screenshots were taken with Playwright. The findings below cite what was seen, not general impressions.

## 1. Audit

### What works and must be kept
- **The printout is the evidence.** The paper sheet with a per-line gutter is the right core idea, and the provenance highlight (clicking a value marks the exact printed characters) is the product's best moment.
- **The engine contract is visible.** Each result has one of four distinct states, and the AI call count is shown.
- **Honest copy** in the hosted demo: recorded drafts, synthetic data, and gate limitations stated verbatim.

### Problems, by severity

| # | Where | Evidence | Impact |
|---|---|---|---|
| A1 | Information architecture | The app is organised around the *demo* rather than the *job*: Home is a marketing page, Process is a strip of 9 scenario buttons, and Onboard is a top-level tab that is meaningless until an unknown printout exists. | First-time users see a toy, not a tool. Repeat users cannot see what they have processed, and their results are not kept anywhere. |
| A2 | Refusal explanation | A single cause (text appended to line 9) produces **two** reasons, "Line 9 · unexplained" and "Required measurement · missing measurement", plus a phantom row "⌀ no fully explained line for Hemoglobin". The generic paragraph below repeats all four possible causes. | The most important screen in the product reads as noisy and partly contradictory, so the user has to infer which item caused which. |
| A3 | What was verified | On refusal the panel says only "nothing is verified". It never says what *was* checked successfully (14 of 15 lines explained, rule intact, layout recognised). | The user cannot tell a slightly altered report from garbage. The brief requires "what the system was able to verify". |
| A4 | Trust evidence | Trust is shown as badges and a mono meta string ("0.5 ms in your browser rule rule-cbc-v1 · v1 · sha256:c7b2…"). The checks that actually ran (layout recognised, hash matches approval, every line explained, units, plausibility) are never shown as checks. | This is "verified" by assertion, not by evidence. |
| A5 | Onboarding | The page is ~6,000 px tall. The draft, gate and approval stack in one right-hand column, so the approval form ends up far down the page. The first stepper cell is empty (a `display: contents` bug). After the gate passes, the badge says "✓ validated" next to the text "As a **draft** it cannot process any report". | The core trust ritual is a long scroll with contradictory status copy. |
| A6 | Rule presentation | The AI proposal is presented primarily as a table of raw RE2 patterns. | Reviewers must read regex to understand what they approve. The human meaning (what it reads, what it ignores, how it recognises the layout) is missing. |
| A7 | Gate evidence | Gate evidence is a flat list of 41–45 rows with case IDs (`LS-line10-appended`), sorted only by pass/fail. | It is hard to see *what kinds* of attack were tried, which is the reassuring part. |
| A8 | Colour semantics | Phosphor green is both the primary action and "accepted". The home thesis uses four state colours decoratively. | "Green button" and "green = safe" blur together, and colour stops meaning one thing. |
| A9 | Template chrome | There are all-caps mono labels everywhere (DEMO MODE ·, LINES, 01 · AI PROPOSES), " · "-joined meta strings and duplicated numbering ("1. 01 · AI PROPOSES"). | It looks generated and dense, and the duplicated numbering is a visible defect. |
| A10 | Mobile | The verdict sits *below* a ~340 px printout and 9 wrapped buttons. The printout animation leaves the sheet blank in captures. The 4-up stats collapse to a 2×2 grid of labels. | On a phone the answer ("refused, and why") is two screens down. |
| A11 | Rule lifecycle | Status is a word badge only, with history as a list of sentences. There is no picture of where a rule sits in draft → checked → approved → active, or what happens on edit and revoke. | Users must read the history to understand lifecycle consequences. |
| A12 | Editing a printout | Editing changes the sample in place and reprocesses it. | Real systems never alter captured data, so the demo teaches the wrong mental model. |
| A13 | Mischief | "Possess this rule 👻" uses an emoji mascot on a safety control. | The joke undercuts the seriousness of the action it demonstrates. |
| A14 | Accessibility | Gutter glyphs are aria-hidden and the line `aria-label` carries the meaning (good). Result changes are announced through a large `aria-live` region that re-reads everything. The theme ignores `prefers-color-scheme`. The skip link was fixed in `5cad312`. | Screen-reader noise; some users get the wrong theme. |

## 2. Principles applied (from established practice, prior knowledge; not fresh browsing)
- **Error summary that links to the problem** (GOV.UK Design System): a refusal starts with a short list of findings, each linking to the offending line.
- **Status = icon + shape + word + colour** (IBM Carbon status indicators, WCAG 1.4.1): no state is carried by colour alone.
- **Show the checks, not a badge** (aviation and clinical checklists): verification is presented as the ordered chain of checks the engine actually ran, with the step where it stopped.
- **Progressive disclosure:** raw regex, hashes and case IDs stay available but sit behind "details". The human meaning comes first.
- **Captured data is immutable** (lab systems, audit practice): an edit creates a new job and the original stays as it was.
- **Annotate the source in its margin** (proof-reading marks, Tufte's integration of text and evidence): the printout itself carries the explanation.

## 3. Design direction: "the annotated printout"

The product is a verification desk for legacy printouts. Its one memorable element is the printout itself, set on continuous-form paper with a **proof-reading margin**. Each line carries a margin note:
- what it was read as (`Hemoglobin 13.5 g/dL`);
- that it is template text;
- or, in red with the only ghost in the interface, that the rule **does not explain it**.

Everything around the paper is quiet.

**Colour.** The default is light (the lab context) and the user's system theme is respected.

| Role | Light | Note |
|---|---|---|
| Desk | `#EEF0EC` | cool grey with a trace of green-bar green |
| Surface | `#FFFFFF` | |
| Ink | `#1A211E` | green-black printer ink |
| Ink (primary actions) | `#1A211E` | primary buttons are ink, so no state colour doubles as "go" |
| Carbon (selection, provenance) | `#3B3FA6` | the carbon-copy mark on a value's source characters; never a state |
| Accepted | `#1D6B45` | |
| Review | `#8A5A00` | |
| Refused | `#B42318` | |
| Unknown | `#5B5675` | |

The dark "night shift" theme maps the same roles.

**Type.**
- **Atkinson Hyperlegible Next** for the interface (built for low-vision legibility, which suits a clinical-adjacent tool), in sentence case, with no all-caps labels.
- **IBM Plex Mono** only for things that *are* machine text: the printout, values, hashes and patterns.

**Layout.**
```
┌ Spoolgeist   Queue  Layouts  How it works            Demo workspace ◐ ┐
├──────────────┬────────────────────────────────────────────────────────┤
│ Print queue  │ Verdict sentence + verification chain                 │
│ ● CBC clean  │ ┌ printout ───────────────────┐ ┌ findings / values ┐│
│ ✕ CBC …      │ │ 9 │ HGB 13.5 … HIV REACTIVE │ │ evidence: rule,    ││
│ ? Lipid …    │ │   │ ↳ not explained  (ghost) │ │ approval, gate     ││
│ + Paste      │ └─────────────────────────────┘ └────────────────────┘│
└──────────────┴────────────────────────────────────────────────────────┘
```
- On **phones** the queue is its own screen, and a job opens with the verdict and findings first and the printout after.
- **Onboarding** is a focused flow (`Layouts → Teach a new layout`): the sample printout stays in view while the panel steps through *Draft → Check → Approve*. The proposal reads as sentences first and regex second.
- The **gate** groups its cases by kind of attack, with counts.

**Restraint.**
- There is one memorable thing: the annotated paper.
- Corners are lightly rounded (6 px) on interactive controls only; panels are square.
- There are no gradients and no shadows except on dialogs.
- Motion is limited to answering an action: the selected line scrolls into view, and a step transition shows what changed.

## 4. What was built (1 Dec 2026)

| Audit item | Change |
|---|---|
| A1 | The queue is the home screen. Samples and pasted or edited printouts are jobs, each checked live against the current rules. Onboarding starts from an unknown printout ("Teach Spoolgeist this layout"). |
| A2, A3 | A one-sentence verdict, then findings that jump to their line. Consequences ("Also not verified: Hemoglobin") are separated from causes, and results read from explained lines are listed as *withheld*. |
| A4 | "What was checked" shows the ordered checks with pass / fail / not-checked, derived only from the result (`verification.ts`, tested). |
| A5 | A four-step flow (draft → gate → approve → in use) beside a sticky sample printout, with a status tag that always matches the copy. |
| A6 | A plain-language rule summary (what it recognises, reads and accepts as fixed text). Patterns sit behind a disclosure. |
| A7 | Gate cases grouped by kind of attack with counts; failing groups open by default (`gate-groups.ts`, tested to cover every case once). |
| A8, A9 | Ink primary buttons; colour only for state; sentence-case labels; mono only for machine text. |
| A10 | Verdict first on phones. On a narrow printout, margin notes move under their line (container query). The queue and job are separate screens on phones and tablets. |
| A11 | A lifecycle track per rule version (draft → checked → approved → in use, with where it stopped). |
| A12 | "Edit a copy" creates a new job; the captured printout never changes. |
| A13 | "Simulate a careless edit", with a dialog that explains what it does. The ghost appears only on unexplained lines. |
| A14 | Results are marked as a region with a polite status; the theme follows the system by default; a landmark is added for the demo notice. axe-core: 0 violations. |

**Known gaps:**
- Review items cannot be resolved in the UI. The screen says so instead of offering a fake action.
- Printout lines are selectable with the mouse; keyboard users select results from the table, which highlights the same line.

## 5. Second pass (1 Dec 2026): story, demonstration, motion

**Critique of the first pass:**
- It explained the product in sentences, and the evidence was a few clicks away.
- Nothing ever happened on screen.
- A judge landing in the queue did not see the problem, or why the approach differs, before having to choose a printout.

**Changes:**
- **Overview (`/`).** A hero on a dark "spool room" band with the printout as a print inset, framed as in a magazine (following Resend's "print inset" and Linear's "product as protagonist"; see DESIGN_RESEARCH.md). In the **duel**, the same approved rule is applied two ways, live, with the visitor's own edits. Then:
  - **Chapter 1:** line accounting and provenance, interactive.
  - **Chapter 2:** the recorded AI draft, in plain language.
  - **Chapter 3:** the real gate as a **mutation matrix** that reveals as it scrolls into view, with "Loosen one pattern" to watch it catch a weakened rule.
  - **Chapter 4:** approval and zero AI.
- **Guided demo.** Five stops through the real workspace, in a dismissible panel (a bottom sheet on phones). It navigates and explains; it never simulates.
- **Replay of decisions.** The job view stages the engine's existing per-line decisions and then the checks in order, labelled "Checked in X ms. Replaying the order of decisions…". It plays once per printout per session, with Skip and Replay. Reduced-motion users get the result immediately.
- **Mutation matrix** in the teach flow's gate step and on gate evidence. Every cell is a real case, and selecting it shows the exact line the gate changed.

**QA findings fixed this pass:**
- the overview jumped 304 px on load (scroll-into-view on a decorative selection);
- the gate replay finished before the visitor scrolled to it;
- the duel's review verdict gave no reason;
- the comparison text called a silently dropped result "harmless";
- the overview's run time was measured outside its cached computation;
- on phones, the nav wrapped and the tampered words were off-screen.

## 6. Third pass (4 Dec 2026): Impeccable critique and Hallmark audit

**Sources:**
- An Impeccable critique of the overview: 41 findings, scored 25/36.
- A Hallmark audit of the same page: 11 more polish-level findings.

Product truth for both is in [PRODUCT.md](../PRODUCT.md).

**What changed:**
- **Duel.**
  - One sentence above both readers judges them against line 9.
  - The search's success claim loses its check mark when it is wrong.
  - Held reports list their values as held, never released.
  - Missing results name themselves ("Refused: Hemoglobin is missing from the printout").
  - Trailing spaces are described rather than quoted.
  - The custom line is set in Plex Mono.
  - One settled status line is announced instead of the whole duel.
- **Gate.**
  - Checks are counted apart from attacks.
  - A rejected rule says so.
  - The detail opens on a real attack and explains structural failures by the rule property that failed.
  - Hovering only previews.
  - The detail waits for the replay to finish.
  - A re-run says which run it was.
- **First visit.**
  - The duel has a visible invitation and an input hint.
  - The eyebrow and the numbered chapter circles are gone.
  - The hero lede is shorter.
  - The switch to the lipid printout is announced, and that printout can be shown.
  - "Teach it a layout" opens the tour at that step.
  - The tour folds to its chip on the overview.
- **Phones.**
  - A verdict summary sits under line 9.
  - Toggle labels are short.
  - The lifecycle is a single column.
  - Rule rows stack.
  - Gate cells are 30px, and the gate detail stays in view.
  - The nav fits at 390px and fades at 360px.
  - `overflow-x: clip` is set, with no `100vw` widths.
- **System.**
  - Every colour goes through a token. Band and paper tokens are fixed across themes.
  - The gutter numbers are at least 4.7:1.
  - Callouts, verdicts and gate details use a full border and a tint instead of a side stripe.
  - Headings are balanced, at 40px for chapter heads.
  - Measured figures are set in Plex Mono.
  - Spacing is on the 4px scale, apart from the paper's own measurements (waived in the CSS stamp).
  - The overview has one content width.
  - Dark-mode bands are lighter than the page.
  - Controls have active states.

**Deferred until after judging:**
These are Hallmark's structural findings. Only a chapter redesign can settle them.
- Words per screen across the chapters (Hallmark 58).
- Identical section gaps and rhythm (59, 9).
- The same text-and-artifact composition three times in a row (32).
- The hero running past the fold at 1440×900, because the duel sits inside it (44c).
- The live hash-binding demonstration in chapter 4 (Impeccable F15).
