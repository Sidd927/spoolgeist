# Demo video script (budget 2:50, hard limit 3:00)

Judges are not required to watch past 3:00, so everything essential is in the first 2:30. Record at 1440×900, light theme, English narration (or captions). No music, or music you have the rights to. Show only what you actually ran. Rehearse the terminal parts twice and keep the font large.

**Before recording (once):**
1. Be on the final, deployed build. In the app, Layouts → Reset demo. Rehearse the Teach path once (declarations, then the same name at approval): if the name or the declarations change after the gate, the rule goes back to draft and must be gated again.
2. Terminal 1: `npm run build -w packages/core` (so the CLIs do not compile on camera), then leave `npm run capture` running.
3. Terminal 2 in the repo root, large font. Pre-run `npm run repair:demo` and `npm run review:demo` once so they are cached and you know their length.
4. The hosted browser demo only replays recorded responses. **Every terminal segment must be labelled as such on screen or in narration.**

| Time | Screen | Narration (adapt to your voice) |
|---|---|---|
| 0:00–0:14 | Overview, headline, the "Two words added" duel | "Hospitals still run lab systems that can only print. An extractor can read a printout and be wrong in a way nobody sees. Spoolgeist lets AI propose a rule once, then takes AI out of the loop." |
| 0:14–0:36 | Open **A tampered printout**. Point at line 9's margin note and the ghost, then "What was checked". | "Two words are added to the hemoglobin line. A normal parser still finds 13.5 and reports success. Spoolgeist requires every character of every line to be explained, so it refuses the whole report and shows the line." |
| 0:36–0:50 | **A clean printout**. Select Hemoglobin: the source characters are marked. Point at "AI calls: 0". | "A clean report is accepted. Every value traces to its exact characters, with zero AI calls." |
| 0:50–1:10 | **An unfamiliar layout** → Teach Spoolgeist → "Draft a rule with AI" | "A new layout, so nothing is read. Now AI is involved. This is a recorded response from a real model, replayed here, with its prompt. It arrives as a draft that cannot read anything." |
| 1:10–1:34 | Under "Which parts change from one printout to the next?": type your name in **Your name**, then on line 3 set `"77120"` to *varies: a 5-digit code*, `"10/29/2026"` to *varies: a real date*, `"0715"` to *varies: a real time*. Leave everything else *fixed (as printed)*. Point at **May be missing: comment line "COMMENT: FASTING SPECIMEN."** and leave it **unticked**. "Run the gate" → "Continue to approval" → the same name, tick the box, "Approve and put in use" → "Open the next patient's printout". | "Nothing about the printout may vary unless a person says so. I declare the account number, date and time variable, narrowly typed. The AI proposed that the fasting comment may be missing; I leave it required. The gate attacks the rule, I approve the exact content and my declarations by name, and the next patient's printout is accepted with zero AI calls." |
| 1:34–1:58 | **Terminal.** `npm run repair:demo`. Show the REPLAY header, "Live AI calls in this session: 0", "gate-passed", then the four change warnings. | "This is a replay of one real repair, labelled as a replay. A rule failed the gate, the failing case went back to the model, and the complete gate ran again. It passed, but look: the model also loosened four patterns. The tool says so." |
| 1:58–2:20 | **Terminal.** `npm run review:demo`. Scroll to "NOT APPROVED", the diff against the active rule, the warning explanation, "You must acknowledge 4 change warning(s)". | "Passing is not approval. A person reviews the diff against the rule it would replace, and approves only by typing their name, then each slot they declare variable and each optional item they allow to be missing, then the warning count and the rule's hash. Nothing is approved here." |
| 2:20–2:36 | **Terminal 2:** `nc 127.0.0.1 9100 < examples/printouts/cbc-whisper.txt`; terminal 1 shows REFUSED, line 9, AI calls 0. | "And it speaks the printer port. A real print job, refused, line 9, zero AI." |
| 2:36–2:50 | Overview evidence strip, then the repo's `/.kiro` folder, then the repo URL. | "Almost thirty thousand generated attacks: none accepted; the rest refused or sent to a person. Synthetic data only, not clinically validated. Specified in Kiro, which also built the repair loop, hooks and review tool; Claude Code built the engine, the app and the later hardening. The repair model was Claude, not Kiro." |

**Say or show on screen, once:** "Synthetic data only. Not a medical device."

**Do not claim:** clinical safety, real-world accuracy, that the browser app runs the repair CLI, that the replay is a live call, that the typed approval name is authentication, or that a hook fired in the IDE unless `node scripts/hooks/evidence.mjs` shows it.

**If you are over 3:00:** cut, in this order, the 0:36–0:50 clean report, the narration about the optional comment (keep the click path), then the `nc` segment. Never skip the declarations: without them the next patient's printout is (correctly) refused. Keep the tampered refusal, the repair replay and the review.

**Kiro segment (only what is true):** show `.kiro/specs/` (two specs), `.kiro/steering/` (five files) and `.kiro/hooks/` (four hooks). Say "configured". Say "fired in the IDE" only if you have the evidence row.

**Trademarks and material:** show no third-party logos other than Kiro (the hackathon's own tool). The sample data is synthetic and generated.
