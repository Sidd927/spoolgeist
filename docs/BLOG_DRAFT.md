# Blog draft (Bonus Blog Prize) and social post (Social Blitz)

> **Bonus Blog Prize requirements** [Devpost Resources, read 1 Dec 2026]:
> - a public post about **Kiro and your project**;
> - on any **third-party** blog platform (for example dev.to, Medium or Hashnode);
> - published **during the Submission Period** (before Fri 4 Dec, 2:00 PM PT);
> - it must **mention it is written as part of the Kiroween 2026 hackathon**;
> - add the URL to your submission.
>
> **Before publishing:**
> - Replace every `⟦FILL⟧` with what actually happened in Kiro, or delete that paragraph.
> - Read it once in your own voice: it should sound like you.
>
> Drafted by Claude Code on 1 Dec 2026.

---

# The parser that refuses: what a Kiro spec taught me about trusting AI with medical printouts

*Written as part of the Kiroween 2026 hackathon (Resurrection category).*

Plenty of lab software still in service is older than the people maintaining it. It cannot export JSON. It cannot speak FHIR. What it *can* do is print, to paper or to a network printer on port 9100.

For Kiroween I wanted to resurrect that printer port. The tempting shortcut is obvious in 2026: point an LLM, or an AI-generated template, at the printout and pull the numbers out. I built **Spoolgeist** because of what that shortcut does to this line:

```
HEMOGLOBIN (HGB)    13.5   g/dL    12.0 - 17.5  HIV REACTIVE
```

Any extractor that *searches* the line for "hemoglobin, then a number" finds `13.5` and reports success. The two words that change the meaning of the whole report are never looked at. Nothing fails. Nothing warns.

## The rule: explain every line, or refuse

Spoolgeist splits the job in two:

- **The AI writes a parsing rule once per layout**, not once per document. Its output is treated as untrusted text and becomes a *draft* that cannot read anything.
- **An adversarial gate attacks the draft.** It generates tampered copies of the printout: text appended to every line, foreign lines, swapped units, removed or doubled results, a second patient-ID line, other layouts. The draft must refuse or escalate every one.
- **A person approves it by name.** The approval is bound to the rule's SHA-256, so changing one character voids it.
- **From then on, the AI is never called.** Every printout is read by a deterministic engine that demands each line match an approved pattern *from its first character to its last*. If anything is unexplained, the whole report is refused, and the line is shown with a small ghost in the margin.

On the live demo you can watch the same approved rule used both ways on the line above. The search "reports success: 4 values". Spoolgeist refuses line 9.

## Where Kiro came in: a spec precise enough to be wrong

I started in Kiro with a spec, not with code. Kiro turned my brief into:
- **11 requirements**;
- **a design with 12 numbered correctness properties**, such as "an unexplained line can never produce an accepted result" and "processing makes zero AI calls";
- **a 34-task plan**.

Then Kiro implemented the foundation:
- the monorepo and toolchain;
- the domain types;
- the RE2 expression runner, so AI-written patterns cannot cause catastrophic backtracking;
- the layout detector;
- a first draft of the extraction engine.

It also wrote **property-based tests** for the expression runner with fast-check. For example, "any pattern with a backreference or lookaround is rejected at compile time". It ran them and recorded them as passed in the spec's task history.

Here is the part I didn't expect. **The spec's real value was that its mistakes were checkable.**

- **The design's rule hash** was `JSON.stringify(rule, Object.keys(rule).sort())`. That looks reasonable. But a replacer *array* is an allow-list applied at every depth, so every nested field (every pattern!) was silently left out of the hash. An approved rule could have been edited without voiding its approval. The spec's own property ("modifying any field invalidates approval") is what made that visible.
- **Kiro's first draft of the engine** matched lines with a *search*. That is exactly the behaviour the whole project exists to prevent. Again, the written property ("unexplained content blocks acceptance") turned a vague worry into a concrete test case. A tampered line either passes or it doesn't.

Both became tests. That is the difference I felt between this and vibe coding: the spec gave me something to be *wrong against*.

I added five steering files: product, safety, workflow, code conventions and architecture. The safety one says never to weaken a validator, gate case or engine refusal to make a test or a deadline easier. I can't point to one output that changed because of them, so I won't claim a dramatic save. What I can say is that they were in front of the agent while it worked on the safety-critical code.

I also added four hooks (core tests on save, the frontend honesty tests on save, a failure report on each prompt, a release check after a task). I ran each command through its runner and watched it pass and fail; for instance, a banned phrase injected into a rendered view made the honesty tests fail and the runner report it. Later I went looking for proof that the IDE had fired them on its own. Kiro's own session records show two of them did: the core tests ran 17 times, each right after Kiro's agent wrote a core file, and the release check ran 30 times after spec tasks. I have no such record for the other two, so I don't claim them.

The second spec was the repair loop: when the AI's drafted rule fails the gate, feed the failing cases back and try again, with the full gate each time and never an auto-approval. One real run fixed the rule in a single call, but the model also loosened four patterns beyond the fix. The gate still passed. That is why the tool prints what changed, and why a person approves the exact version. A later hardening pass in Kiro found a genuine gate gap (a missing unit pin) and fixed it with a test that fails without the fix.

## Honesty about tools

Kiro's monthly credits ran out partway through. I continued with Claude Code, against Kiro's spec, and after more credits arrived the repair loop, hooks, steering and the review tool were done in Kiro, and every place the implementation departs from the spec is written down with a reason. The repository's `PRIOR_WORK.md` lists which tool built what, and Kiro's own execution history sits in `/.kiro`. I'd rather lose points for that than blur it, especially in a project whose entire point is *not* hiding things.

## Attacking it myself

When the engine was done, I tried to break it the way a sceptical reviewer would. Two attacks worked:

1. **An injected second `PATIENT ID` line was accepted.** Each line was individually "explained", so the report passed with two patient identities. Now a fixed-text line may repeat only word for word. A variant goes to a person, and the gate attacks every rule this way.
2. **Real print streams were refused entirely.** CRLF line endings and right-padded lines failed the whole-line match. Strictness that refuses normal input isn't safety, it's brokenness. An ingestion step now normalises *only* line endings and padding, reports what it changed, and never touches anything inside a line.

Then I measured it. Across three synthetic layouts and their AI-drafted, approved rules, I generated **29,944 tampered printouts**:
- Spoolgeist accepted **0**.
- The *same patterns used as a search* "succeeded" on **67.2%**.
- **9,000 of 9,000** legitimate variants (new values, patients, dates, CRLF) were accepted.

CI enforces the zero on every commit. That zero was not always true. A later audit added one more attack class: a print job cut off after its results. The engine **accepted all 3,000**, because header and footer lines had been optional. Now they are required, and the report keeps that history. The same audit found that the gate could be fooled. A rule with one extra, broad "ignore" pattern was refused for an unrelated reason while it silently absorbed the altered line, and the gate counted that refusal as a pass. Now the altered line itself has to be the reason. The next day a release audit showed that this was still not enough. A pattern the gate never exercised, such as a hidden alternative on an optional line, could still slip through, and no finite set of test lines can prove an arbitrary regex safe. So the engine stopped running arbitrary regexes. Every line pattern must now be a template: literal text plus typed slots. Each slot stays fixed to the printed value unless the person approving the rule declares what may vary, and how narrowly. The same audit found that my own evaluation had counted printouts dated 4257-21-75 as "legitimate". That is fixed too, and the report says so.

All data is synthetic, and none of this says anything about real lab printouts. It is evidence about one design choice: search versus explain-every-line.

## Printing to a ghost

Finally, the resurrection itself. `npm run capture` starts a RAW/AppSocket listener on port 9100, the protocol legacy systems use to print to network printers. Send it a printout and it answers in the terminal:

```
job 1  882 bytes  sha256 8cf2f1a20953
  layout: Complete Blood Count (LABSYS/370 LAB-CBC-01), rule v1
  REFUSED: 1 of 15 lines not explained; nothing released
    line 9: unexplained  "HEMOGLOBIN (HGB)          13.5   g/dL        12.0 - 17.5  HIV REACTIVE"
    not verified: Hemoglobin (missing-measurement)
  AI calls: 0
```

The AI proposed. The deterministic system verified. A person approved. And the unexplained data stayed visible.

**Links:**
- **Try it:** https://sidd927.github.io/spoolgeist/
- **Code (MIT):** https://github.com/Sidd927/spoolgeist

*Synthetic data only; Spoolgeist is a hackathon prototype, not a medical device.*

---

## Social Blitz post (5 winners; judged on the quality of insight about Kiro)

> **Requirements:**
> - starts with **#KiroweenHackathon26**;
> - about your favourite thing about Kiro and how it changed your approach;
> - published during the Submission Period;
> - add the URL to your submission.

```
#KiroweenHackathon26 My favourite thing about Kiro: the spec gave me something to be wrong against.

Kiro turned my brief into 11 requirements and 12 correctness properties before any code. Two of those properties later exposed real bugs: a rule hash that ignored nested fields, and a matcher that searched lines instead of explaining them. Both became tests.

I build differently now: write the property first, then let the code try to break it.

Project: Spoolgeist, AI drafts a parser for legacy lab printouts once, then never touches a document again. https://sidd927.github.io/spoolgeist/
```

*(Edit freely. A truthful alternative from the later Kiro work: "A passing gate looked like a finished one. Reading the gate's cases against the engine in Kiro showed an extract with no pinned unit slipped through, so g/dL could be read as mg/dL. The fix came with a test that fails without it." Do not claim a hook caught something unless you have seen the IDE fire it.)*
