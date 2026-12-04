# Security review (Claude Code, 28 Nov 2026)

This covers the hosted static demo and the core library. It is a prototype review, not an audit.

## Trust boundaries
| Input | Trust | Handling |
|---|---|---|
| Printout text (sample, pasted or edited copy) | untrusted | Input limits (300 lines, 400 characters per line, 40,000 characters). RE2 linear-time matching only. Any unexplained character refuses the report. Rendered by React as text, never as HTML. Pasted and edited printouts are kept in this browser's `localStorage` (at most 30); nothing is sent anywhere. |
| AI model output (rule proposals) | untrusted | `parseRuleProposal`: 50 KB cap, shape checks, every pattern must compile in RE2 (no backreferences or lookarounds) and be at most 300 characters. Status or approval fields in the output are ignored. The result is a **draft** that cannot process reports. |
| Rule drafts | untrusted until approved | Validation gate, then a typed-name approval bound to the content hash. The hash is recomputed before every run. |
| `localStorage` state | the visitor's own | Re-hashed on load; tampered records become `invalidated`. Malformed state falls back to the seed. This is **not** an audit trail: a visitor can rewrite their own browser state. The demo says so. |

## Threats considered
- **Ambiguous identity (found 1 Dec by probing).** A second, *different* line that matches a fixed-text pattern, such as an injected `PATIENT ID : SYN-99999 …`, was accepted, because each line was individually explained. It now goes to review (`template-variation`), and the gate attacks every variable template line this way.
- **Ingestion.** `normalizePrintout` changes only CRLF/CR line endings, trailing whitespace and leading form feeds, and reports each. Content inside a line is never altered, so NULs, control characters and look-alike digits are still refused.
- **Hidden content beside a value** (the motivating attack). Every classification must match the whole line, and the gate appends text to every line of the sample. Tests: `engine.test.ts` P1/P1b, `validation-gate.test.ts`.
- **Prompt injection through the printout.** A printout given to the AI could ask for a permissive rule. Mitigations:
  - the gate rejects catch-all and trailing-`.*` patterns, a match-everything layout and cross-layout matches;
  - a human must approve.
  - **Residual risk:** a rule can be strict on the sample yet permissive on fields it declares variable. The gate does not mutate those fields (see Limitations).
- **ReDoS.** Rule patterns run only on re2js. Native `RegExp` is used only on fixed, non-rule patterns. **Finding fixed:** `extractJsonObject` used a backtracking native regex over model output, which was quadratic: about 113 ms on a 49 KB input, capped by the 50 KB limit. It now uses string scanning, and a timing test covers it.
- **Time.** JavaScript cannot pre-empt a synchronous match. The per-report budget is checked between lines. The real bound is linear-time RE2 plus the input limits. The docs do not claim a hard timeout.
- **XSS.** No `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `new Function` (checked by grep). The CSP meta tag allows only `'self'` for scripts, fonts and connections, and `object-src 'none'`. (`frame-ancestors` cannot be set from a meta tag, and GitHub Pages does not allow custom headers.)
- **Third-party requests.** None. Fonts are self-hosted (OFL), with no analytics or CDNs. `referrer` is `no-referrer`.
- **Secrets.** The hosted build contains no API keys and makes no AI calls. The recording script uses the developer's local `claude` CLI login; no key is stored in the repo. `.env` files are git-ignored.
- **Dependencies.** `npm audit` on 28 Nov 2026 reported 0 vulnerabilities, both production-only and in full.
- **Floating point.** Values are compared as exact decimal strings. Ratio heuristics use floats but can only *add* review flags.

## Print listener (packages/capture)
- **Binding:** it binds to **127.0.0.1 by default**. Exposing it on a network needs an explicit `--host`, and it has **no authentication**: anyone who can reach the port can submit jobs. Use it only on a trusted, isolated segment, and only with synthetic data.
- **Size and time:** jobs are capped at 64 KB, a 10 s idle time and (since 3 Dec) a 60 s absolute deadline. Oversized, idle, over-deadline, empty and non-UTF-8 jobs are quarantined, not processed. Concurrent connections are capped at 16.
- **Failure isolation (3 Dec):** an exception while processing or storing one job quarantines that job (`processing-error`); the listener keeps serving.
- **Storage:** raw bytes are written before any processing, named by timestamp and SHA-256 (no client-controlled paths), with mode 0600, in a 0700 directory.
- **Rules file:** records that fail hash verification, or (since 3 Dec) do not re-parse to exactly the same canonical rule, are ignored and reported. A rules file is trusted only as far as its approvals: it carries approver names but no signatures, so anyone who can write it can rewrite a rule, its hash and its approval together.
- **No AI and no network calls** on this path.

## Engineering hardening review (Claude Code, 3 Dec 2026)
Every finding was demonstrated by a failing probe before it was fixed. Each fix has regression tests that fail on the previous code. Decisions D45–D51.

| Finding | Severity | Status | Evidence |
|---|---|---|---|
| **Gate bypass by absorption.** Mutation cases counted any refusal as a pass. The shipped CBC rule plus one `ignore` pattern `[A-Z ()]+ +[0-9.]+ +.*` passed the complete gate and, once approved, accepted a CBC printout with an injected `POTASSIUM (K) 9.9 mmol/L` line. | High: the gate is the main defence against over-broad AI rules | Partly fixed by D46 (the altered line itself must be unexplained; new case BL-02b). **A release audit on 4 Dec showed D46 was not enough** (next row). | `structural-absorption.test.ts` |
| **Gate bypass by a pattern the gate never exercises.** An `ignore` pattern that explains no sample line (`[A-Z]+ +[0-9.]+ +.*`, `COMMENT: .*`), or a hidden alternative on an optional line (`PATIENT ID : SYN-[0-9]{5}\|COMMENT: [A-Z ,]+`), passed the complete gate at the parent commit and after D46. Once approved, the rule accepted an injected result or an unknown comment. Finite probes cannot close this: no finite set of test lines can prove an arbitrary regex safe. | High | **Fixed at the root (D52-D54):** the engine executes only line templates, a grammar with no alternation, wildcards, optional parts or broad classes; every variable slot is fixed to the sample unless a named person declares a narrow type; optional lines cannot contain slots | `line-template.test.ts`, `field-declarations.test.ts` |
| **The shipped BMP rule accepted a printout with no PATIENT ID line.** The recorded AI draft classified the identity lines as optional `ignore`. | High (results with no patient identity) | Fixed (D53): identity lines are required roles | `field-declarations.test.ts` |
| **Variable fields accepted anything of their shape**: impossible dates (2026-02-30), another ward, `PAGE 1 OF 2` (a lost second page), other reference ranges. | Medium | Fixed (D54): undeclared slots are fixed to the approved value; declared slots are validated (real dates and times, exact-width codes, ranges, approved words) | same files |
| **Benign evaluation counted illegitimate printouts** (dates like 4257-21-75) as legitimate. | Methodology | Fixed (D58); figures regenerated | `docs/EVALUATION.md` |
| **Found while implementing D57 (never committed):** the first migration checked "is this a template" before the hash, so a rule tampered in browser storage was replaced by a fresh active seed, erasing the evidence. | High (if shipped) | Fixed before commit: integrity is checked first, and only intact records migrate | `line-template.test.ts`, `field-declarations.test.ts` |
| **AI-proposed optionality took effect unreviewed (4 Dec closure).** An AI draft that classified a specimen warning as an optional comment, or marked a measurement `required: false`, made it optional with no person seeing it: a printout without the warning, or without the result, was accepted. | High (a missing clinical warning or result accepted silently) | Fixed (D60): every item is required unless the reviewer confirms the AI's proposal, by name, in the Teach view, the Layouts re-review or the review CLI; the confirmation is bound into the approval; a confirmed absent item is accepted with a visible note | `approval-semantics.test.ts`, `migration-optionality.test.ts`, `repair-review-approval.test.ts`, `listener.test.ts` |
| **Approvals carried no grammar or role-semantics version (4 Dec closure).** A change to what a template or role means would have reinterpreted stored approvals silently. | Medium | Fixed (D59): versions in the field policy, the gate evidence and an approved-artifact digest; older approvals become re-review cases, the engine refuses them | `approval-semantics.test.ts`, `listener.test.ts` |
| **Seed migration overwrote by name (4 Dec closure).** The browser migration replaced any intact record approved under the seed's name, including a visitor's own rule, with a fresh seed approval. | Medium (loss of a visitor's work in their own browser) | Fixed (D61): only the exact historical seed (pinned content hash, approver and time) is replaced; everything else is preserved, invalidated with a reason, and offered for re-review | `migration-optionality.test.ts` |
| **Truncated printouts accepted.** A print job cut off after its last result (end marker lost) was accepted, in 3,000 of 3,000 evaluation variants. | High: silent loss of whatever followed the cut | Fixed (D45): header and footer lines are required; gate cases LS-truncated-end and -start; evaluation class added | `structural-absorption.test.ts`, `docs/EVALUATION.md` |
| **Self-contradictory validation evidence accepted.** `{passed: true}` with failing or zero cases could validate a rule. Reachable only by code that builds results by hand. | Medium (defence in depth) | Fixed (D47) | same file |
| **Duplicate approval revoked the new rule.** Approving the same reviewed draft twice left the layout with no rule and wrote a misleading audit entry. Fails closed. | Medium (correctness of the audit trail) | Fixed (D47) | `stale-review.test.ts` |
| **Listener availability.** One failing job could stop the listener. A trickling sender held a connection open indefinitely. Connections were unbounded. An invalid stored pattern was accepted at load. | Medium (local, 127.0.0.1 by default) | Fixed (D48) | `listener.test.ts` |
| **Hook check name could escape the state directory** (`runner.mjs ../x`). | Low (local developer tool) | Fixed (D50) | `hook-runner.test.ts` |
| **Hook runner left `RUNNING` on an early SIGTERM** (found by the Node 22 CI run, 4 Dec). Signal handlers were installed only after the check was spawned. Never reported as passed, but the record was not truthful. | Low (local developer tool) | Fixed (D62): handlers first; a check ended by a signal and an unreadable status are reported, never counted as passed | `hook-runner.test.ts` |
| Unused runtime dependencies (`hono`, `@hono/node-server`, `zod`) widened the audited runtime surface | Low | Removed | `package.json` |

**Checked, no defect found:**
- ReDoS: RE2 only, and patterns are capped at 300 characters.
- Duplicate measurement ids: rejected by the parser.
- Concatenated reports go to review.
- Decimals: the 71-test contract.
- Unit mismatch and unpinned units: D25.
- Approval replay after a change: the engine re-hashes on every run.
- Prompt fencing in the repair prompt: line breaks, backticks and fence markers are neutralised.
- Accidental live AI calls: `--live` is required.
- Secrets in the bundle, the tree and the history: none found.
- Unsafe HTML rendering: none.
- Provider endpoints in the browser bundle: none.

**Accepted risks (documented, not fixed):**
- Approval, field declarations and optional-item confirmations are by typed name, an acknowledgement label rather than an authenticated identity. Rule stores are not signed. The content hash, policy hash and approved-artifact digest are SHA-256 integrity checks, not authentication: anyone who can write a rules file or the browser's `localStorage` can rewrite a rule, its field policy, the hashes, the digest and the approval together.
- Line order is not enforced: a footer that appears before the results is accepted, provided every required line is present.
- **Declared slots vary within their declared bounds.** Any real date for a `date` slot, any digits of the right width for a `code` slot, any listed word for a `word` slot. Every value is reported on its line. Declaring too much loosens the rule; declaring too little refuses legitimate printouts. That judgement is the declarer's, and only the declarer may approve.
- **Literal text in a rule is trusted,** including optional comment lines. A rule that spells out `COMMENT: RESULTS INVALID` as an optional comment explains that line; reviewing literal text is the approver's job.
- **A missing optional item a reviewer confirmed** (for example the lipid fasting comment, once confirmed) is accepted with a visible note. An optional line cannot carry data, but its absence can still matter clinically; that is why it stays required until a person confirms otherwise (D60).
- **The layout-detection pattern is still a free regex.** It only selects a rule; a wrong selection leads to refusal, not acceptance.
- Raw print jobs are kept indefinitely in the spool directory (mode 0600).
- Hook status files keep the last 25 lines of test output, locally and gitignored.

## Not covered
- Printer languages (PCL, PostScript) and non-UTF-8 code pages: refused or quarantined, not interpreted.
- Multi-user deployment, authentication and tamper-evident audit logs.
- Real patient data. Use synthetic data only.
