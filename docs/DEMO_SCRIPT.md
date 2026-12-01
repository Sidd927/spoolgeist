# Demo video script (target 2:45, hard limit 3:00)

Record at 1440×900 in the light theme. Reset the demo first (Layouts → Reset demo). Narration is in quotes.

| Time | Screen | Narration |
|---|---|---|
| 0:00–0:15 | Overview: headline, then the duel ("Two words added"): search-based extractor succeeds, Spoolgeist refuses | "Hospitals still run systems that can only print. AI can read those printouts, but an AI that is wrong one time in a thousand is not acceptable for lab results. Spoolgeist lets the AI propose once, then takes it out of the loop." |
| 0:15–0:40 | Queue → **CBC, text added to a result**. Point at line 9's margin note and the ghost, then "What was checked" stopping at "Every line explained". | "This printout has two words added to the hemoglobin line. A normal parser still finds 13.5 and reports success. Spoolgeist requires every character of every line to be explained by an approved rule. This line isn't, so the whole report is refused. The ghost marks the line; nothing is silently dropped." |
| 0:40–1:00 | **CBC, patient SYN-00417**. Select Hemoglobin in "Results released": the exact characters are marked. Point at "AI calls: 0". | "A clean report is accepted. Every value traces to the exact characters it came from. And this ran with zero AI calls, in the browser, in about a millisecond." |
| 1:00–1:15 | Quick clicks: **unit changed** (refused), **truncated** (refused), **implausible** (review) | "A unit swap, a missing line: refused. An implausible value: sent to a human. Never guessed." |
| 1:15–1:30 | **Lipid profile, SYN-77120** → Teach Spoolgeist this layout | "A printout from a different lab system. No rule knows it, so nothing is extracted. Now, and only now, AI is involved." |
| 1:30–1:50 | Draft a rule with AI. Show the plain-language summary; open the prompt briefly. | "The model drafts a rule. This is a real response, recorded and replayed here, with its prompt hash. It arrives as a draft. A draft can't touch a single report." |
| 1:50–2:10 | Run the gate: 42/42, grouped by kind of attack. Point at "What this gate does not prove". | "The gate tries to break it: appended text on every line, injected lines, swapped units, truncation, other layouts. Forty-two cases. And it says plainly what it does not prove." |
| 2:10–2:25 | Approval slip: type a name, tick the box, "Approve and put in use" → "Open the next patient's printout": accepted, 0 AI calls | "A human signs it, bound to this exact content. The next patient's report: parsed deterministically. The AI is never asked again." |
| 2:25–2:45 | Overview chapter 3 → **Loosen one pattern**: one red cell, select it to show the attack that gets through (or Layouts → Simulate a careless edit → Run the gate) | "Now a little mischief. Loosen one pattern. The hash changes, so the approval is void instantly, and the gate catches the loosened line. AI may propose. Deterministic systems verify. Humans approve. Unexplained data remains visible." |
| 2:40–2:50 | Terminal: `npm run capture`, then `nc 127.0.0.1 9100 < examples/printouts/cbc-whisper.txt` prints REFUSED, line 9, AI calls 0. Cut to the overview evidence strip: 26,954 attacks, 0 accepted. | "And it speaks the printer port itself. Twenty-seven thousand generated attacks: zero accepted." |
| 2:50–2:58 | Kiro: the spec, steering and hooks in `/.kiro` (only what was really built in Kiro), repo URL | "Specified in Kiro. Synthetic data only." | "Specified in Kiro, built with Kiro and Claude Code. Synthetic data only." |

**Do not claim:** clinical safety, real-world accuracy, certification, or that the hosted demo calls an AI live.
