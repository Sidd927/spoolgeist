# Spoolgeist: winning playbook

**Status:** strategic source of truth. **Author:** Claude Code, 1 Dec 2026 (IST); revised after implementation (see §11).

**Deadline:** **Fri 4 Dec 2026, 2:00 PM PT** (Sat 5 Dec, 03:30 IST). About 3.5 days remained when this was written.

**Evidence labels used throughout:**
- **[OFFICIAL]** quoted from kiroween.devpost.com (Overview, Rules, Resources), read on 1 Dec 2026.
- **[EVIDENCE]** verified in this repository, its CI, the live site or a primary source.
- **[INTERPRETATION]** our reading of the evidence.
- **[RECOMMENDATION]** what we should do.

---

## 1. Executive verdict

**What Spoolgeist is.** A verification layer for legacy lab systems that can only *print*. An AI drafts a parsing rule for a printout layout once. The rule must survive an adversarial gate of generated tampered printouts and a named person's approval, which is bound to its SHA-256. After that, every printout is parsed deterministically in the browser with **zero AI calls**, and any line the rule cannot explain *in full* refuses the report and is shown.

**The problem.** Results trapped on paper or print streams. The usual fix, OCR or LLM or template extraction, can *silently* return a value while ignoring nearby text that changes its meaning. Our overview shows a search-based extractor reading `13.5` from `HEMOGLOBIN … 13.5 g/dL … HIV REACTIVE` and reporting success.

**Strongest advantage** [INTERPRETATION]:
- **The safety contract** ("every line explained, or refuse") is enforced by code.
- It is **demonstrated live** with the same rule run two ways, and **attacked by a gate a visitor can break**.
- It is backed by property and adversarial tests.

The combination is uncommon. Its *components* are not: AI template generation is already commercial (Astera ReportMiner), and print capture is commercial (VeryPDF, Retro-Printer, RedTitan).

**Why it could win:**
- It is a crisp, memorable, *true* demonstration of a real failure mode.
- It has a coherent trust model.
- Its engineering is unusually rigorous for a hackathon: 160+ tests, property tests, a mutation gate, a security review and honest disclosures.
- It fits Resurrection: the printer port.

**Why it could lose:**
1. **Kiro usage is thin.** "Technological Implementation" is *literally* "How thoroughly and skillfully does the project use Kiro?" [OFFICIAL], worth 20%. Stage One is a pass/fail "reasonably applies the required tools" [OFFICIAL]. Our `/.kiro` has **one spec and four executed tasks, with no steering, no hooks, no MCP and no powers** [EVIDENCE]. Most of the code was written with Claude Code after the credits ran out [EVIDENCE, PRIOR_WORK.md].
2. **The impact case rests on a hypothesis.** We have no customer evidence [EVIDENCE: research report 03].
3. **Judges cannot "use the dead tech".** Last year's Best Resurrection winner, Faxi, let judges send a real fax [EVIDENCE: devpost.com/software/faxi-16iecy]. Our hosted demo has no printer.

**Single biggest opportunity.** Real, visible Kiro work in the remaining days (steering, hooks and a spec for a new capability), built in Kiro by the entrant. This could move a 20% criterion from weak to strong *and* removes the disqualification risk.

**Single biggest weakness.** The same thing, plus anything in the write-up that overstates Kiro's share.

**Winning strategy** [RECOMMENDATION]:
1. **Make Kiro usage real and visible.** Request credits today; do the remaining specs, steering and hooks in Kiro; disclose exactly.
2. **Harden the core story with evidence a sceptic accepts.**
   - Fix the two engine gaps the probe found.
   - Add a measured adversarial evaluation (Spoolgeist against a search-based extractor on thousands of generated variants).
   - Make the printer port real with a local RAW/9100 capture listener the video can show.
3. **Submit to Resurrection, plus Best Demo** (automatic), and the Blog and Social bonuses (cheap, with Kiro-specific content).
4. **Freeze features on Thu 3 Dec** and spend the rest on the video, write-up and submission.

---

## 2. Official requirements

| Requirement | Source | Mandatory | Status | Evidence | Remaining action | Risk if incomplete |
|---|---|---|---|---|---|---|
| Built with Kiro (IDE, CLI, Web or Crew); "insufficient use … disqualification" | Rules §Project Req. | Yes (Stage One) | **At risk** | `.kiro/specs/golden-path-application` (spec + `tasks.meta.json`: tasks 1–4.1, Property 11/12 PBT passed) | Do further work **in Kiro**: steering, hooks, a new spec. See KIRO_RESUMPTION_PLAN.md | **Disqualification** |
| New project, built during 30 Oct–4 Dec; disclose pre-existing work | Rules "New Projects Only" | Yes | Met | Research repo from 21–22 Nov (inside the period); PRIOR_WORK.md discloses it | Keep the disclosure accurate | Disqualification |
| Public GitHub repo with all source, assets and instructions | Overview | Yes | Met | `Sidd927/spoolgeist` is PUBLIC (gh API) | Push the final branch (needs your approval) | Disqualification |
| OSI licence detectable in About | Overview | Yes | Met | licenseInfo MIT (gh API) | None | Disqualification |
| `/.kiro` at the root, not ignored, showing specs, hooks and steering | Overview | Yes | **Met on 2 Dec** (two specs, five steering files, four hooks; hook firing in the IDE still to be evidenced, USER_ACTIONS A8) | `.kiro/` is tracked; `.gitignore` notes "never ignore /.kiro" | Steering and hooks created in Kiro | Low score; Stage One risk |
| Working app URL | Overview | Yes | Met (old UI) | sidd927.github.io/spoolgeist returns 200, serving `5cad312` | Deploy the final branch; **keep it live until 29 Jan 2027** (judging period) [OFFICIAL] | Cannot judge |
| Text description | Overview | Yes | Draft | docs/SUBMISSION_DRAFT.md | Finalise | Weak presentation |
| Demo video under 3 min, public YouTube, working on device, no copyrighted music | Overview | Yes | **Not started** | docs/DEMO_SCRIPT.md | You record and upload it | Presentation 20%; incomplete submission |
| Kiro write-up (IDE/CLI/Web/Crew, agents, hooks, specs, steering, MCP, PBT, powers) | Overview | Yes | Draft | SUBMISSION_DRAFT.md | Write it after the Kiro work, truthfully | Technological Implementation 20% |
| Category selected | Overview | Yes | Planned: Resurrection | | Select it on Devpost | — |
| Judging-period availability | Rules (judging 16 Dec–29 Jan) | Implied | Static hosting | GitHub Pages | Do not break `main` after submission | Broken demo during judging |

---

## 3. Award-category strategy

| Award | Official criteria (summary) | Fit | Evidence | Gap | Pursue? | Effort | Notes |
|---|---|---|---|---|---|---|---|
| **Overall (1st/2nd/3rd)** | The five equal criteria [OFFICIAL] | Medium | Live demo, tests, story | Kiro depth; impact evidence | Automatic | — | An entry can win Overall **or** Category, not both [OFFICIAL] |
| **Best Resurrection** ($5k) | "Bring your favorite dead technology back to life" | **Strong** | Printer-port / print-stream theme; legacy-printout UI | A real printer endpoint (P1-3) | **Primary** | — | Faxi precedent: a usable legacy channel wins |
| Frankenstein | "Stitch together a chimera of technologies" | Weak | — | It would be forced | No | — | Only one category can be selected |
| Skeleton Crew | Template plus 2 distinct apps | Weak | — | It would be forced | No | — | Needs two app folders |
| Costume Contest | "Haunting UI … spooky design elements that enhance function" | Medium (the ghost marks unexplained lines) | Redesign branch | We chose restraint over spooky | No (one category only) | — | Resurrection fits better |
| **Best Demo** ($1k) | "No extra steps. All eligible submissions are considered" | Good | The live duel, the gate matrix | The video | **Automatic** | — | |
| Best Startup ($10k) | Founder of a startup with a LinkedIn profile and website | **None today** | No startup exists | It would be fabricated | **No** | — | Only if you genuinely are a founder |
| Best Student: Resurrection ($1.5k) | All members are students; proof | Unknown | — | Your status | **Only if true** | Low | Your decision (USER_ACTIONS A6) |
| Ghost of Kiroween Past ($2k) | Registered for Kiroween 2025 | Unknown | — | Your 2025 registration | Only if true | Low | USER_ACTIONS A6 |
| Kiro Crew App ($1k) | A Kiro Crew app repo | None | — | Not built with Crew | No | — | |
| **Bonus Blog** (100 winners) | A public post on a third-party platform about Kiro and the project, during the period | Achievable | — | Writing and publishing | **Yes** | 2–3 h | Topic: "Property tests and an adversarial gate caught what an LLM parser would miss", truthful about the Kiro share |
| **Social Blitz** (5 winners) | A post starting with #KiroweenHackathon26, about Kiro | Achievable | — | Posting | Yes | 20 min | It must be about Kiro specifically |

**Prioritisation:** Resurrection (category), then Best Demo (free), then Blog and Social (cheap, need you), then Student or Ghost (if eligible). **Do not** chase Startup, Frankenstein, Skeleton or Crew.

---

## 4. Competitive analysis (sources: research report 03 and 30, URLs listed there; Faxi re-verified on 1 Dec)

| Alternative | What it does | Strength | Weakness for this problem | How Spoolgeist differs | Is the difference genuine? |
|---|---|---|---|---|---|
| Monarch (Altair / Siemens) | 35+ years of report mining; print-stream decomposition | Mature; many formats | Human-built templates; no adversarial validation is advertised | AI-drafted rule plus generated-attack gate plus whole-line contract | Partly. We have not tested Monarch's failure behaviour. |
| Astera ReportMiner | **AI "Auto-Generate Layout"** templates; validation rules | Ships our "AI drafts a template" idea | Validation is user-defined; no published "unexplained text blocks acceptance" | The gate *generates* attacks; refusal on any unexplained character | Partly. We should **not** claim AI templating as novel. |
| VeryPDF / Retro-Printer / RedTitan | Capture print output from closed hosts | Real print capture, hardware options | Capture, not verified extraction | Verified extraction after capture | Yes, but we are only a prototype listener |
| Unstract (open source) | LLM extraction with dual-LLM "challenge" | LLM consensus, human-in-the-loop | AI runs on every document | Zero AI per document after approval | Yes: the AI-per-document contrast is genuine |
| Cloud document AI (Textract, Azure DI, Google Document AI) | OCR plus fields with confidence | Scale, images | Confidence scores, not refusal on unexplained content | Deterministic refusal contract | Yes, for text print streams. Not for scanned images (we do no OCR). |
| HL7 engines (Mirth / NextGen, PilotFish) | Route structured messages | Standard interoperability | Need structured input | Upstream of them | Complementary, not competing |
| Faxi (2025 winner) | Fax, then vision LLM, then agents | Usable legacy channel; impressive pipeline | Trusts the AI on every fax | AI zero times per document | A true contrast. Use it respectfully. |

**Positioning change** [RECOMMENDATION]: say "**a safety contract for AI-built parsers**", not "AI parses printouts". Lead with *refusal* and *zero AI per document*. Never claim AI templating or print capture as novel.

---

## 5. Technical gap analysis (verified on 1 Dec against code, tests and a live engine probe)

| # | Area | Finding | Severity | Evidence | Fix | Effort | Before submission? |
|---|---|---|---|---|---|---|---|
| G1 | Engine safety | **A second, different template line is accepted**, e.g. an injected second `PATIENT ID : SYN-99999 …` line, or a second "VERIFIED BY" footer. Identity becomes ambiguous and nothing says so. | **High** | Probe on the seeded CBC rule: `accepted` | Engine: a template (non-result) classification that matches lines with *different* text means review ("which is authoritative?"). Verbatim repeats such as separators and blanks stay fine. Add a gate mutation that duplicates each variable template line with one digit changed (expect review). | 2–3 h with tests | **Yes** |
| G2 | Ingestion | **Trailing spaces or `\r` refuse every line.** Real print streams are often right-padded or use CRLF. Benign printouts would be refused. | High (usefulness) | Probe: `refusal` on all 15 lines | A documented ingestion step `normalizePrintout`: CRLF and CR to LF, strip trailing spaces and tabs, report counts. Keep everything else (tabs mid-line, control characters, NULs) so it still refuses. Show "normalised on capture" in the job. | 2 h | **Yes** |
| G3 | Engine | Line order is not enforced. Swapping result lines or moving the footer is accepted. | Low | Probe | Document it. Each value line is self-describing, so values stay correctly attributed. A full skeleton check would need a schema change: CUT. | — | Document only |
| G4 | Engine | Leading zeros (`013.5`) are accepted as printed | Low | Probe | Document it; the value is still exact | — | No |
| G5 | Evidence | **No measured evaluation.** Claims rest on unit and property tests, not on rates across many attacks. | High (judge-visible) | No eval harness in the repo | Seeded adversarial corpus per layout: unsafe classes (must never be accepted) and benign classes (must be accepted); compare with the search-based extractor; publish docs/EVALUATION.md; CI asserts 0 unsafe accepts | 3–4 h | **Yes** |
| G6 | Resurrection | **No real printer endpoint**; "printer port" is a metaphor today | Medium–High | server.ts is a stub (honest copy test) | A local RAW/9100 listener (Node `net`): persist each job and hash, normalise, process with an exported rules file, print the verdict. The README shows `nc` and `lp` usage; the video shows a print job refused. | 4–5 h | **Yes** (P1) |
| G7 | AI depth | The AI drafts once, from recordings. There is **no live path and no repair loop**. | Medium | scripts/record-drafts.ts only | CLI: draft (live via `claude -p` or an API key), gate, and if it fails, re-draft with the failing cases (the prompt already supports gate feedback). Never auto-approve. | 4 h | P2, if time |
| G8 | Persistence | Browser localStorage only; no audit trail | Medium | state.ts | Document it as demo-only. A hash-chained audit log is P3. | — | Document |
| G9 | Interop | No FHIR/LOINC export | Low for this pitch | — | **CUT.** Unvalidated FHIR would be a misleading claim | — | No |
| G10 | Kiro | No steering, hooks, MCP or powers | **Critical (score)** | `.kiro/` | KIRO_RESUMPTION_PLAN.md, done by you in Kiro | You | **Yes** |
| G11 | Ops | The live site is the old UI; the branch is unmerged | Medium | gh, curl | Merge and deploy after your review (USER_ACTIONS) | 10 min | Yes |

**Already strong** [EVIDENCE]:
- **Engine:** whole-line RE2 matching; exact decimals; required measurements; rule hash re-verified per run; input limits.
- **Workflow:** an untrusted-proposal parser; a lifecycle with hash-bound approval; a gate with 40+ cases per layout.
- **Evidence:** 162 tests, including property tests; axe-clean UI; CSP; no third-party requests; honest copy tests.

---

## 6. Improvements considered

| Improvement | Problem solved | Judges care? | Strengthens thesis? | Feasible? | Proof | Verdict |
|---|---|---|---|---|---|---|
| G1 template-repeat review + gate mutation | Identity ambiguity passes silently | Yes: a security reviewer's first question | **Directly** | Yes | Unit, property and gate tests; probe now `review` | **Must** |
| G2 ingestion normalisation | False refusals on real print streams | Yes (Impact: "would someone use this") | Keeps strictness honest | Yes | Tests on CRLF and padding; control characters still refuse | **Must** |
| G5 adversarial evaluation | No measured claim | **Yes**: numbers are memorable | **Directly** | Yes | EVALUATION.md, CI threshold | **Must** |
| G6 printer-port listener | The metaphor isn't real | Yes (Resurrection, the Faxi lesson) | Yes | Yes | An integration test over TCP; video | **High** |
| G7 AI draft-and-repair loop | The AI looks peripheral | Some | Yes ("AI proposes, gate rejects, AI repairs") | Maybe | Mocked-provider tests plus one recorded real run | P2 |
| Hash-chained audit log | Tamper-evident history | Some | Some | Yes | Tests | P3 |
| FHIR export | Interop story | Some | No, and the claims risk is high | Partly | — | **CUT** |
| More UI polish | — | Diminishing | No | — | — | **CUT** (the redesign is done) |
| Mutation-testing score (Stryker) on core | Proves test strength | Some | Some | Risky with vitest 5 | — | P3 (the research repo already did mutation testing for the v4 engine) |

---

## 7. Critique rounds and what they changed

**Round A: a competing team's view.**
- *"You're polishing a UI while your Kiro story is thin. We'll beat you on Technological Implementation with five specs, hooks and an MCP server."* Accepted. Kiro work is now P0, and UI work is cut.
- *"Your 'novelty' is ReportMiner plus a gate."* Accepted. Positioning moves to the safety contract with measured evidence (G5).
- *"Judges can't print to you."* Accepted. G6 moves to P1.
- *"FHIR would impress."* Rejected: unvalidated interop claims are a liability.

**Round B: principal engineer and security reviewer.**
- *"Your probe shows a second patient-ID line is accepted. Your headline claim 'nothing unexplained passes' is technically true, because the line *is* explained, but misleading in spirit."* Accepted. G1 is the top engineering task, and the claim wording now says "every line explained, and template lines may only repeat verbatim".
- *"Strictness that refuses CRLF is not safety, it's brokenness."* Accepted. G2 is a transparent, tested normalisation.
- *"The time budget is post-hoc."* Already documented honestly.
- *"localStorage approvals are not an audit trail."* Already stated in the UI; no claim to fix.
- *"The search-based comparison could be a straw man."* Partly accepted. It uses the *same approved patterns*, and a test pins it. G5 must report it as "same patterns, search semantics", not as "competitor X".

**Round C: a judge with 30 s, 3 min or 5 min.**
- **30 s:** the overview duel lands ("search says success; Spoolgeist refuses line 9"). Risk: they don't scroll to the gate. Mitigation: the video shows the gate break within 90 s.
- **3 min (video):** the problem, the duel, teaching a layout, the gate catching a loosened rule, a printer job refused at the terminal (G6), and Kiro specs and hooks on screen. **Doubt trigger:** "Was this built with Kiro?" The answer must be visible and truthful.
- **5 min (repo):** README to EVALUATION.md to `/.kiro`. If `/.kiro` holds only one spec, a Kiro judge marks Technological Implementation down regardless of code quality.
- **Changed:** the evaluation numbers go into the README's first screen and the overview. The video script includes the Kiro segment. A "Built with Kiro, and what wasn't" section stays prominent and honest.

---

## 8. Roadmap and critical path (feature freeze: Thu 3 Dec, 18:00 IST)

**P0, submission-critical:**

| Task | Where | Acceptance | Who |
|---|---|---|---|
| Request or redeem Kiro credits | Devpost / Kiro | Credits on the dashboard | **You**, today |
| Kiro work: steering, hooks, a new spec (see KIRO_RESUMPTION_PLAN.md) | `/.kiro` | Real artifacts committed from Kiro sessions | **You**, in Kiro |
| G1 template-repeat review + gate mutation | core engine, gate | Probe gives `review`; tests; all recordings still pass | Claude Code |
| G2 ingestion normalisation | core `ingest.ts`, app paste, listener | CRLF and padding accepted with a note; control characters refused | Claude Code |
| Merge and deploy after review | GitHub | Live site serves the final build | **You** approve |
| Video, write-up, submission | YouTube, Devpost | Submitted before 4 Dec, 14:00 PT | **You** (drafts by Claude Code) |

**P1, winning differentiators:**
- **G5 evaluation:** EVALUATION.md, a CI threshold, and numbers in the README and overview.
- **G6 RAW/9100 listener:** `nc` and `lp` demos, plus a TCP integration test.

**P2:** G7 AI draft-and-repair CLI; a blog draft; the final README pass.

**P3:** hash-chained audit log; Stryker on core.

**CUT:** FHIR/ABDM export; more UI redesign; Startup or Frankenstein positioning; OCR; a multi-user backend; hosted printer endpoint (needs a server and changes infrastructure, so it would need your approval and money).

**Critical path:**
1. Credits.
2. Kiro sessions (Tue–Wed).
3. Claude Code P0/P1 in parallel (Tue–Wed).
4. Freeze (Thu).
5. Merge and deploy, then video, then write-up (Thu).
6. Submit (Fri morning IST, well before 03:30 IST Sat).

---

## 9. Kiro integrity
The full plan for work done in Kiro itself is in [KIRO_RESUMPTION_PLAN.md](KIRO_RESUMPTION_PLAN.md).

Rules we follow:
- No steering, hooks or specs are written by Claude Code and placed in `/.kiro`.
- No fabricated Kiro history.
- The write-up states which parts each tool built (PRIOR_WORK.md is the record).

---

## 10. Results after implementation (1 Dec 2026, branch `redesign/product-experience`; nothing merged, pushed or deployed)

| Item | Status | Commit | Evidence |
|---|---|---|---|
| G1: a template line repeated with different text goes to review, and the gate attacks it | **Done** | `44625ae` | Engine unit and property tests; gate case `LS-lineN-varied-repeat`; the seeded rules now face 48 cases and pass. The probe's second patient ID now gives `review`. |
| Test-infrastructure fix: the app's tests used a stale compiled core | **Done** | `44625ae` | `npm test` builds core first. (CI was safe.) |
| G2: documented ingestion normalisation | **Done** | `1fb940e` | A CRLF, padded stream is refused raw and accepted normalised; tricks inside a line still refuse; idempotence property |
| G5: adversarial evaluation | **Done** | `361ab78` | docs/EVALUATION.md: **26,954 unsafe, 0 accepted; search-based 63.5% "succeeded"; 9,000 of 9,000 benign accepted.** CI asserts the zero. Shown not to be vacuous: disabling G1 fails 8 test files. A drift test guards the published numbers. |
| G6: RAW/9100 print listener + rules export | **Done** | `6867725` | 10 real-TCP integration tests; the CLI verified with `nc`; a browser-exported rules file loads and verifies in the listener |
| G7: AI repair loop | **Done in Kiro** (spec `ai-repair-loop`, 2 Dec) | `22afdd4`, `1666b6b`, `076f839`, `2b9583d` | Pure core plus CLI; 732 tests; 1 recorded live run (1 call, 48/48 gate, nothing approved); held-out corpus on the repaired rule: 8,977 unsafe, 0 accepted. Limits: [AI_REPAIR_LOOP.md](AI_REPAIR_LOOP.md). |
| Clean-checkout CI emulation | **Passed** | — | Fresh worktree: `npm ci`, typecheck, 191 tests, build; `npm audit`: 0 vulnerabilities |
| UI check of new surfaces | **Passed** | — | Evidence strip and export in the production build; no console errors |

**Totals (updated 2 Dec 2026, depth-1 clean clone):** 1,117 tests pass, 1 skipped (the full evaluation runs only with `EVAL_FULL=1`). The earlier rows of this table keep the figures of their date. Typecheck is clean. The production build works.

## 11. Re-evaluation and final self-critique

**Re-scored against the official criteria** [INTERPRETATION, 1–10, before → after this session]:

| Criterion | Before | After | Why |
|---|---|---|---|
| Potential Impact | 5 | 6 | The listener makes "it reads what legacy systems print" concrete, and normalisation removes false refusals on real streams. There is still no user evidence. |
| Technological Implementation (= **Kiro usage**) | 3 | 3 | **Unchanged: nothing this session was done in Kiro.** This is now the decisive gap. |
| Design | 7 | 7 | The redesign is done. The evidence strip adds proof, not polish. |
| Innovation | 6 | 7 | The safety contract is now *measured*, against the same patterns used as a search. That is uncommon and memorable. |
| Presentation | ? | ? | It depends on the video, which is not recorded yet. |

**The most sceptical judge's remaining objections, and our honest answers:**
1. *"Kiro barely built this."* **True today.** Only Kiro sessions can fix it (KIRO_RESUMPTION_PLAN.md). If no credits arrive, the write-up must still be honest. Expect a low Technological Implementation score and a real Stage One risk. **This is the biggest remaining risk, and it is yours to act on.**
2. *"All data is synthetic; who needs this?"* Partly unanswerable before the deadline. The best we can do is be honest: "a hypothesis about hospital IT with print-only systems". Lead with the general safety contract, not market claims.
3. *"0 of 26,954 is on your own generator."* True, and EVALUATION.md says so. Its value is the *contrast* on identical patterns, plus reproducibility. Don't overclaim it in the video.
4. *"Line order isn't enforced."* True, and documented (G3). Values stay correctly attributed.
5. *"The listener has no auth."* True; localhost by default and documented. It is a demo of the channel, not a deployment.

**What changed because of this critique:**
- The video script now gives Kiro a dedicated segment.
- USER_ACTIONS ranks credits and Kiro sessions above everything.
- The evaluation is presented as a contrast with stated limits, not as a guarantee.
