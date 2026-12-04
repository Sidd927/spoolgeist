# Kiroween 2026 submission draft: Spoolgeist (Resurrection)

> **Before you submit:**
> - Replace every `⟦FILL⟧` block with what *actually* happened, or delete it.
> - Do not submit with a placeholder left in.
> - Every number below comes from the repository; re-check it if the code changes.
>
> Drafted by Claude Code on 1 Dec 2026; the Kiro section and test figures were updated in a Kiro session on 2 Dec 2026. For the entrant to edit. Field names follow the Devpost form.

---

**Project name:** Spoolgeist

**Tagline (short):** AI drafts the parser once. A gate attacks it, a person signs it, and every printout after that is read with zero AI, or refused.

**Category:** Resurrection

**Links:**
- **Repository (MIT):** https://github.com/Sidd927/spoolgeist
- **Live demo:** https://sidd927.github.io/spoolgeist/
- **Video:** ⟦FILL: YouTube URL⟧

---

## Inspiration
Many hospital laboratory systems still in service can only *print* their results. The data exists, but it leaves the machine as a printout or a print stream to port 9100.

The obvious modern fix is to point an AI or a template extractor at the printout and pull the numbers out. That has a quiet failure mode. A line that reads

```
HEMOGLOBIN (HGB)    13.5   g/dL    12.0 - 17.5  HIV REACTIVE
```

still yields `13.5`, and the extractor reports success. The words that change the meaning of the report are simply never looked at.

We wanted to resurrect the printer port without inheriting that failure: a system where **nothing a rule cannot explain is ever silently dropped**.

## What it does
**AI may propose. Deterministic systems verify. Humans approve. Unexplained data remains visible.**

1. **AI proposes a rule, once per layout.** For a printout no rule knows, a model drafts a declarative parsing rule from an exact, versioned prompt. Its output is untrusted text. It is parsed into a *draft* that cannot read a single printout.
2. **An adversarial gate tries to break it.** The gate generates tampered copies of the printout and runs the draft against each:
   - text appended to every line;
   - a foreign line;
   - swapped units;
   - removed or doubled results;
   - a second, different patient-ID line;
   - other layouts;
   - oversized input.

   - a printout cut off at its end or start;
   - a result line for a test the rule does not know.

   Each must be refused or sent to a person, and the clean printout must be accepted. For a refusal to count, the altered line itself must be the line left unexplained. Our three layouts face 47–53 cases each. Since 4 Dec, a rule's line patterns must also be **line templates**: literal text and typed slots only, with no alternatives, wildcards or optional parts. A finite gate cannot prove an arbitrary pattern safe, so arbitrary patterns are not executed. Every variable slot (an ID, a date, a ward) stays fixed to the printed value unless the approving person declares a narrow type for it.
3. **A person approves it, by name.** Approval is bound to the rule's SHA-256 content hash. Change one character and the approval is void. The engine re-hashes the rule on every run.
4. **Deterministic, zero-AI reading from then on.** Every line must match an approved pattern *from its first character to its last* (RE2, linear time). Anything unexplained refuses the whole report, and the line is shown in the margin with the app's only ghost. Duplicate or implausible values go to a person. Values stay the exact printed decimals.
5. **The printer port itself.** A local RAW/AppSocket listener on TCP 9100 accepts real print jobs.
   - It keeps the raw bytes under their SHA-256 and decodes strictly.
   - It quarantines oversized, idle, over-deadline or undecodable jobs, and a job that fails in processing, without stopping the listener.
   - It checks each job with the approved rules and prints the verdict, always with `AI calls: 0`.

**Try it in 3 minutes** (or read [docs/JUDGE_GUIDE.md](docs/JUDGE_GUIDE.md), which also covers the local repair, review and print-port demos with no credentials):
- The live overview applies the *same approved rule* two ways to a tampered printout you can edit. A search-based extractor "reports success: 4 values". Spoolgeist refuses line 9.
- Below that, press **Loosen one pattern** and watch the real gate catch the weakened rule.
- Then take the guided demo: refusal, provenance, an unknown layout, teaching it (recorded AI draft, your declarations of what may vary and of any AI-proposed optional item, then the gate, then your approval under the same name), and the next patient read with zero AI.

**Measured, not just claimed:**
- **29,944** generated attacks on three layouts, using their real AI-drafted rules: **0 accepted** (23,674 refused, 6,270 sent to a person for review).
- The same patterns applied as a search "succeeded" on **67.2%**.
- **9,000 of 9,000** legitimate variants were accepted.
- The evaluation found a real defect: printouts cut off after their results were **accepted, 3,000 of 3,000**, until the 3 Dec fix (header and footer lines are now required). It also had a flaw of its own: until 4 Dec, its "legitimate" class included printouts dated 4257-21-75. The report keeps both histories.

It is reproducible in about 10 seconds, and CI enforces the zero (`docs/EVALUATION.md`, with its limits stated).

## How we built it

**Stack:**
- TypeScript throughout.
- A pure engine package (`re2js`, exact decimal comparison, a pure-TS SHA-256 so hashes match in Node and the browser).
- React 19 + Vite as a static app on GitHub Pages; the engine runs in the visitor's browser.
- A Node `net` print listener.
- vitest + fast-check: **1,301 tests pass, 2 skipped** on Linux, as in CI (the skips run only with `EVAL_FULL=1`: the full evaluation report writer and a count printer). They include property-based, adversarial, real-TCP integration, copy-honesty and hook-contract tests.

### How Kiro was used
*Written to be exactly true. Kiro built the foundation. When the monthly credits ran out on 28 Nov, development continued in Claude Code against Kiro's spec. `PRIOR_WORK.md` records who did what, commit by commit.*

- **Spec-driven development (Kiro IDE).**
  - **What the spec contains:** Kiro produced the `golden-path-application` spec in `/.kiro/specs/`: 11 requirements, a design with 12 numbered correctness properties, and a 34-task plan in 6 groups.
  - **How the spec was used:** it became the contract every later change was measured against. Each place we departed from it is recorded with a reason in `docs/DECISIONS.md`.
  - **How this compared with vibe coding:** the spec was precise enough that *its own* mistakes were findable.
    - **The hash:** the design hashed rules with `JSON.stringify(rule, Object.keys(rule).sort())`. A replacer *array* is an allow-list at every depth, so nested fields were silently dropped. Editing a pattern would **not** have voided an approval.
    - **The matcher:** Kiro's draft engine matched lines with a *search*, which accepts the HIV REACTIVE line above.

    Both were caught when we reviewed the code against the spec's own properties, using Claude Code after the credits ran out. Both became tests.
- **Kiro implemented** tasks 1 (monorepo and toolchain), 2 (domain types), 3.1 (the RE2 expression runner) and 4.1 (the layout detector), plus a first draft of 5.1 (the extraction engine). That draft is committed unmodified as `5021208`. Kiro's execution history for these tasks is in `.kiro/specs/golden-path-application/tasks.meta.json`.
- **Property-based testing (Kiro).** Kiro wrote fast-check properties for the expression runner (Property 11: unsafe RE2 constructs are always rejected at compile time; Property 12: timeout handling), ran them and recorded them as passed. Property tests then became the backbone of the project: every safety claim in the engine has a property behind it.
- **Steering.** Five files in `.kiro/steering/` (product, safety, workflow, code conventions, architecture). The safety file states the rule "never weaken a validator, gate case or engine refusal to make a test, feature or deadline easier" and the definition of done, and they were in the agent's context for the work below. We cannot show a single before-and-after output change from them, so we do not claim one.
- **Agent hooks.** Four hooks in `.kiro/hooks/`: core tests on a core save, the frontend honesty tests on a frontend save, a failure report on each prompt, and a release check after a task. Each command was verified by running it through its runner, on a success path and a failure path. **Kiro's own session records show two of them firing inside the IDE**: the core-safety check 17 times, each right after Kiro's agent wrote a core file, and the release check 30 times, after spec tasks, all on 2 Dec. The failure report and the honesty guard have **not** been observed firing. `docs/KIRO_HOOKS.md` classifies every claim by its source, and `node scripts/hooks/evidence.mjs --kiro` reproduces it on the machine that ran Kiro.
- **A second spec, `ai-repair-loop`, specified and implemented in Kiro.** When an AI-drafted rule fails the gate, a bounded loop feeds the real failing cases back to the model and challenges the correction with the complete gate again. A model can never approve its own rule. Kiro wrote requirements, design and tasks, then implemented them with its spec-task-execution sub-agent, including property-based tests. One real run was recorded: one model call, and the gate passed 48 of 48 (the gate of that date; the same rule passes today's 51). The model had also broadened four value patterns beyond the fix, so the tool prints a change summary with warnings. On our held-out corpus the repaired rule faced 9,974 unsafe variants and accepted 0. One success is not a reliability measurement.
- **A hardening audit and a review path, in Kiro.** The audit found a real gate defect (an extract with no pinned unit passed the gate and the engine accepted `g/dL` read as `mg/dL`); it was fixed with a new gate case and a test that fails without the fix. A review-and-approve CLI now shows the diff against the failed draft and against the rule it would replace, explains each warning, and approves only through the real lifecycle after typed confirmations. Typed confirmations are not authentication, and a determined local actor can drive them.
- **MCP, powers, custom agents, Kiro CLI/Web.** None. We used the Kiro IDE (spec, steering, hooks, agent and its task sub-agent) only.
- **What surprised us.** The unit-pinning gap sat behind a passing gate with 47 cases. Reading the gate's own cases against the engine's behaviour found it; a passing gate had looked like a finished one. It happened again on 3 Dec, in a Claude Code audit: a rule with one extra measurement-shaped `ignore` pattern passed the complete gate and then accepted an injected result line, because a refusal for an unrelated reason had counted as a pass. The gate now requires the altered line itself to be the reason. A release audit the next day showed that this was not enough: a pattern the gate never exercised could still hide an alternative. So the engine stopped executing arbitrary regexes altogether (line templates and typed, human-declared slots).

**Other AI used:**
- **In the product:** the rule drafts were produced by a real model (`claude-sonnet-5-5`) from the exact prompt in `onboarding-prompt.ts`. They were captured once with `scripts/record-drafts.ts` and stored unedited, with the prompt's SHA-256. The hosted demo replays them and makes no live AI calls.
- **In development:** Claude Code was used for the research prototype (21–22 Nov), disclosed in `PRIOR_WORK.md`, and for the frontend, evaluation and print listener (28 Nov to 1 Dec). Kiro did the work in the Kiro list above.
- **In the repair experiment:** the live run called the external model `claude-sonnet-5-5` through the `claude` CLI. That model is the product's provider, not the tool that wrote the code.

## Challenges we ran into
- **Strictness against usefulness.** Whole-line matching is what makes refusal trustworthy, but real print streams use CRLF and right-pad lines with spaces, and the strict engine refused *everything*. We added an ingestion step that changes only line endings, trailing padding and page-eject form feeds. It reports each change and never touches anything inside a line. A property test pins this.
- **Being attacked by ourselves.** Probing the finished engine, we found an injected **second patient-ID line was accepted**: each line was individually "explained". A fixed-text line may now repeat only word for word. A variant goes to a person, and the gate attacks every rule with it.
- **An honest comparison.** It would have been easy to compare against a straw man. The comparison extractor uses the *same approved patterns* and differs in exactly one decision, searching versus matching the whole line. A test pins that it reports success exactly where the engine refuses.

## Accomplishments we're proud of
- Zero accepted out of 29,944 generated attacks, with the comparison and the limits published next to the number.
- A real port-9100 listener: you can print to it.
- Every safety claim on screen is backed by a test, including tests that fail if the UI ever claims a live AI path that doesn't exist.

## What we learned
- A spec is most valuable when it is precise enough to be *wrong in a checkable way*.
- "AI in the loop" and "AI on the hot path" are different design decisions. Moving the AI to rule-authoring time, behind an adversarial gate, made the per-document path deterministic, fast (under 1 ms per printout) and explainable.

## What's next for Spoolgeist
- An in-app panel for reviewing a repaired draft (today the review and approval run in a CLI, and the hosted demo is replay-only).
- Printer-language support (PCL / PostScript text extraction) in front of the same strict engine.
- Talking to hospital IT and integrators. The customer problem is still a hypothesis; we have no user validation yet.

## Built with
typescript · react · vite · re2js · fast-check · vitest · node.js · github-pages · kiro · claude

**Limitations (stated in the app):**
- Synthetic data only.
- Not a medical device; no clinical validation.
- Approvals live in browser storage and are not an audit trail. The CLI review writes an audit file, but the approver is a typed name, not an authenticated identity.
- Line order is not enforced.
- The gate is evidence, not proof.
