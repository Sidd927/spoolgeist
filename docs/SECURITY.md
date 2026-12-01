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
- **Size and time:** jobs are capped at 64 KB and a 10 s idle time. Oversized, idle, empty and non-UTF-8 jobs are quarantined, not processed.
- **Storage:** raw bytes are written before any processing, named by timestamp and SHA-256 (no client-controlled paths), with mode 0600, in a 0700 directory.
- **Rules file:** records that fail hash verification are ignored and reported. A rules file is trusted only as far as its approvals: it carries approver names but no signatures.
- **No AI and no network calls** on this path.

## Not covered
- Real print streams (PCL, PostScript, code pages) and RAW port 9100 capture.
- Multi-user deployment, authentication and tamper-evident audit logs.
- Real patient data. Use synthetic data only.
