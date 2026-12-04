# Judge guide

Spoolgeist is a Kiroween 2026 entry in the **Resurrection** category. This page lets you test it without the developer present. Everything uses **synthetic data**. It is a prototype, not a medical device, and nothing here is clinically validated.

> **Before submission (delete this note):** the live URL below must serve the redesigned build. At the time of writing, `main` and the live site still hold the earlier build. Confirm that "Loosen one pattern" appears on the live overview page after the merge and deploy.

## 1. The problem and the idea
Many hospital laboratory systems can only **print** results. Pointing an AI or a template at the printout and reading numbers out of it has a quiet failure: a line such as

```
HEMOGLOBIN (HGB)    13.5   g/dL    12.0 - 17.5  HIV REACTIVE
```

still yields `13.5`, and the extractor reports success. The words that change the meaning are never looked at.

Spoolgeist's trust model, in order:
1. An AI may **propose** an extraction rule, once per layout. Its output is untrusted text.
2. An **adversarial gate** tries to break the rule with generated tampered printouts.
3. A **named person approves** the exact rule. Approval is bound to the rule's SHA-256 content hash; any change voids it.
4. After that, every printout is processed **deterministically with zero AI calls**. Each line must be explained in full by an approved pattern. A line that is not explained refuses the **whole** report, and the line is shown, never dropped.

A passing gate is necessary, never sufficient.

## 2. The hosted demo (no install)
**URL:** https://sidd927.github.io/spoolgeist/ (static site; the engine runs in your browser; state is in `localStorage`).

The hosted demo **replays recorded real model responses** and makes **no live AI calls**. It has no server.

Fastest path (about 3 minutes): the overview page runs the real engine on every panel. Then use the guided demo, or these links on the start page:

| To see | Open | What to look at |
|---|---|---|
| A tampered report refused | "A tampered printout" | Line 9 is marked in the margin; nothing is released; "What was checked" stops at "Every line explained". |
| An accepted report with provenance | "A clean printout" | Select Hemoglobin under "Results released": the exact source characters are marked. It says `AI calls: 0`. |
| An unfamiliar layout | "An unfamiliar layout" | Nothing is read. |
| AI rule proposal | Press "Teach Spoolgeist this layout", then "Draft a rule with AI". Before "Run the gate", type your name and mark the account number as a code, the date as a real date and the time as a real time (everything else stays fixed to the printed value). The draft proposes the `COMMENT: FASTING SPECIMEN.` line as optional: it stays required unless you tick it | This **replays a recorded response** from a real model (`claude-sonnet-5-5`) with its prompt hash. You can read the prompt. |
| The validation gate | "Run the gate" | Dozens of generated attacks, grouped by kind, and a panel stating what the gate does not prove. |
| Human approval | Type the **same** name, tick the box, "Approve and put in use" | The approval is bound to the exact content and to the field declarations; only the person who declared can approve. The same holds for optional items you ticked: they are part of what you approve, and a printout missing one is accepted with a visible note; an unticked one is refused. If you declare nothing, the next patient's printout is refused: their account number and date differ from the sample. |
| Repeat deterministic processing | "Open the next patient's printout" | Accepted, zero AI calls. |
| A careless edit | Overview: "Loosen one pattern", or Layouts: "Simulate a careless edit" | The hash changes, so the approval is void; the gate catches the loosened pattern. |

Reset anytime with Layouts, then "Reset demo".

## 3. Local technical demonstrations (Node 22, no credentials)
```bash
git clone https://github.com/Sidd927/spoolgeist && cd spoolgeist
npm ci
npm run typecheck && npm test        # on Linux (as in CI): 1,301 pass, 2 skipped (the report writer and a count printer; both run with EVAL_FULL=1). On macOS a Linux-only hook-runner test is also skipped: 1,300 pass, 3 skipped
```

### The printer port (TCP 9100)
```bash
npm run capture                                              # terminal 1: listens on 127.0.0.1:9100
nc 127.0.0.1 9100 < examples/printouts/cbc-whisper.txt       # terminal 2: REFUSED, line 9, AI calls: 0
```
Other files in `examples/printouts/`: `cbc-clean.txt` (accepted), `cbc-implausible.txt` (needs review), `cbc-truncated.txt` (refused), `lipid-unknown.txt` (unknown layout). A non-UTF-8 job is quarantined, never half-processed. Rules come from `examples/demo-rules.json` or from the app's "Export rules for the print listener".

### The AI repair loop: **replay, no model, no credentials**
```bash
npm run repair:demo
```
This replays one **recorded real model response** through the real repair CLI and the **complete** validation gate. It says so in its output: "Replayed run: mock/replayed provider; no live AI call was made." It writes nothing in the repo. What you will see: the repair starts from a deliberately loosened synthetic CBC rule that failed one gate case (text appended to line 15). The recorded model response is re-checked by the complete gate and passes in one attempt, and **four change warnings** report that the model also broadened four value patterns. The CLI calls its replay mechanism a "mock provider"; that is only the mechanism's name, and the response is the recorded real-model output. The result is a validated **draft awaiting a human**, nothing approved.

### Human review and approval of the repaired rule: **local CLI**
```bash
npm run review:demo        # read-only review: approves nothing, writes nothing; lists every slot as fixed or declared
```
It re-parses the stored response as untrusted, re-hashes it, re-runs the complete gate, and shows the diff against both the failed draft and the active rule it would replace. It explains each warning.

To approve it yourself (this needs an interactive terminal and **you** as the decision-maker; no flag can answer for you):
```bash
node scripts/review-repair.ts packages/app/src/frontend/demo/recordings/cbc-repair1.json --out /tmp/spoolgeist-approved.json \
  --declare 3:f0=code:5 --declare 3:f1=date --declare 3:f2=time --declare 4:f2=date --declare 4:f3=time --declare 11:f0=code:2
```
You type your full name, then each declared slot's key to confirm it, then the key of each item you allowed to be missing with `--optional line:<i>` or `--optional measurement:<i>` (the review lists every item the AI proposed as optional; each stays REQUIRED otherwise; this recorded repair proposes none), the warning count, and the first 12 characters of the content hash. (Without `--declare`, every slot stays fixed to the sample, and printouts of other patients are refused.) Approval goes through the real lifecycle function, so it is hash-bound. It writes the new rules file and `/tmp/spoolgeist-approved.json.audit.json`. It never overwrites the input. Load the result into the listener with: `node packages/capture/dist/cli.js --rules /tmp/spoolgeist-approved.json`.

### The evidence
```bash
EVAL_FULL=1 npx vitest run packages/app/src/frontend/__tests__/evaluation.test.ts   # regenerates docs/EVALUATION.md
```
Reproducible: 29,944 generated unsafe variants on three layouts, 0 accepted (23,674 refused, 6,270 sent to review); 9,000 of 9,000 generated benign variants accepted. The same patterns used as a search would have "succeeded" on 67.2% of the unsafe variants. The live-repaired CBC rule, run through the same generator (a different rule, not tuned on this corpus): 9,974 unsafe, 0 accepted; 3,000 of 3,000 benign accepted (`EVAL_FULL=1 npx vitest run packages/app/src/frontend/__tests__/repair-live-heldout.test.ts --silent=false` prints these counts).

Read the report's "How to read this" and "History" sections too:
- Most unsafe classes mirror mutations the gate itself tries.
- A truncation class added on 3 Dec found a real defect: the engine of that date accepted 3,000 of 3,000 cut-off printouts. That defect is fixed.

## 4. What is real, recorded, replayed and not built
| | Status |
|---|---|
| Deterministic engine, gate, hashing, approval lifecycle | Real code, runs in your browser and in Node. |
| AI rule drafts in the hosted demo | **Recorded** responses from a real model, replayed. No live call. |
| AI repair, `npm run repair:demo` | **Replay** of one recorded real repair. No live call. |
| The recorded repair | One genuine live run: **one call, repaired on the first attempt**, gate 48 of 48 at the time (the gate now has 53 cases, and the recorded rule passes all 53). It is evidence the loop works once. It is not evidence of multi-attempt reliability, and it showed the model can broaden patterns beyond the fix. |
| Live repair (`--live`) | Needs the `claude` CLI and your own authentication. Optional; you do not need it. |
| `--mock-provider` | Canned test responses. Not a model. Used by tests. |
| Repair approval in the browser | **Not built.** Review and approval run in the local CLI. |
| The approver's identity | A **typed name**. It is not authentication. A determined local user can drive the prompts through a pseudo-terminal. |
| Data | **Synthetic only.** No real patient data anywhere. |
| Real-world validation | **None.** No clinical validation, no customer deployments, no accuracy claim about real printouts. |
| Printer languages (PCL/PostScript) | Refused, not interpreted. Plain text only. |
| Evaluation | Generator-specific synthetic evidence. It is not proof of universal safety. Since 4 Dec 2026 "benign" means only variation a person declared (another patient code, real dates and times); see the report's history. |
| Optional items and versions | An item the AI marks optional (a comment line, a measurement) is required until a person confirms it. Approvals record the template-grammar and line-role versions and a SHA-256 digest of rule plus field policy; an approval under other versions must be re-reviewed. The digest checks integrity of an **unsigned** store; it is not authentication, and the typed name is an acknowledgement label, not an identity. |
| Line patterns | Since 4 Dec 2026 only **line templates** run: no alternatives, wildcards or optional parts, and every variable slot is fixed unless a named person declares a narrow type. A finite gate cannot prove an arbitrary regex safe, so arbitrary regexes are no longer executed. |
| Kiro hooks firing in the IDE | **Two of four observed** in Kiro's own session records: the core-safety check (17 runs, each after the Kiro agent wrote a core file) and the release check (30 runs, after spec tasks), on 2 Dec. The failure report and the honesty guard have not been observed firing. Run `node scripts/hooks/evidence.mjs --kiro` on the machine that ran Kiro. |

## 5. How Kiro and Claude Code were used
See [PRIOR_WORK.md](../PRIOR_WORK.md) for the commit-level record, [KIRO_HOOKS.md](KIRO_HOOKS.md) for hook evidence, classified by source (configured, hand-tested, simulated, observed in Kiro's own records), and `.kiro/` for the specs and steering. The AI used **inside the product** (the repair experiment and recorded drafts) is `claude-sonnet-5-5` called through the `claude` CLI. It is not Kiro.
