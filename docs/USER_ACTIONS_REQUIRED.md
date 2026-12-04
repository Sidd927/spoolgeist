# Actions only you can take

**Last updated:** 4 Dec 2026 (Claude Code: line-template redesign, D52–D58; requirement closure, D59–D61). Branch `redesign/product-experience`; nothing is pushed, merged or deployed.

**Deadline:** submissions close **Fri 4 Dec 2026, 2:00 PM PT** (Sat 5 Dec, 03:30 IST). There are no extensions.

**Sources:** kiroween.devpost.com (Overview, Rules and Resources tabs), read on 1 Dec 2026.

Items are ordered by urgency. "Blocks" says what cannot happen until the item is done.

## Deadline
**Fri 4 Dec 2026, 2:00 PM PST = 22:00 UTC = Sat 5 Dec, 03:30 IST.** No extension is assumed. Aim to submit by **Thu 3 Dec evening IST**.

## Requires you (in this order)
1. **Merge and deploy first (blocks everything else).** The live site and `main` still hold the earlier build, and `main` has no steering, hooks or `ai-repair-loop` spec in `/.kiro`. Judges see `main`. Review `redesign/product-experience`, then tell me exactly "merge and deploy" (I will not do it unprompted). After the deploy, confirm on the live overview page that "Loosen one pattern" exists, and run the judge-guide paths once.
2. **Hook evidence in the IDE (optional, about 10 minutes).** Kiro's own session records already show two hooks firing 47 times on 2 Dec (core-safety and release-readiness); run `node scripts/hooks/evidence.mjs --kiro` to see them. **Saving in the editor (⌘S) did not fire these hooks** in our test, and in the Kiro 1.5.49 code we read, `PostFileSave` is dispatched only when *Kiro's agent* writes a file with its file tools. To add `via=hook-stdin` evidence from the current runner, and to try the two unobserved hooks, follow "Remaining manual verification" in [KIRO_HOOKS.md](KIRO_HOOKS.md) in a **new** Kiro agent session. (The temporary editor-save probe comment in `packages/core/src/index.ts` was removed on 4 Dec, by deleting only that line.)
3. **Recording the demo since 4 Dec:** in "Teach Spoolgeist this layout", type your name *before* running the gate. Mark the account number as a code, the date as a real date and the time as a real time, then approve under the same name. If you declare nothing, the next patient's printout is (correctly) refused. The AI draft also proposes the `COMMENT: FASTING SPECIMEN.` line as optional: it stays **required** unless you tick it (D60), and if you tick it, a printout without it is accepted with a visible note.
   - **CI, for when you push:** the workflow runs only on a pull request, a push to `main`, or a manual dispatch. Pushing this branch alone runs nothing. A push to `main` **or a manual dispatch deploys** to GitHub Pages; only pull requests skip the deploy. Every job uses Node 22.
4. **Run the review CLI as the human (5 minutes).** In an interactive terminal: `npm run review:demo` to read it, then `node scripts/review-repair.ts packages/app/src/frontend/demo/recordings/cbc-repair1.json --out /tmp/spoolgeist-approved.json` and type your own answers. I will not type approvals for you. Tell me if anything is unclear to a first-time reader.
5. **Record the video** (under 3:00, public on YouTube, English or subtitled, no copyrighted music). Follow [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Record on the deployed build.
6. **Publish the blog and the social post** on public third-party platforms, only after you have edited them. I have not published anything.
7. **Devpost submission.** Fill in the Video URL (the only remaining `⟦FILL⟧`), paste [SUBMISSION_DRAFT.md](SUBMISSION_DRAFT.md), and make your own eligibility confirmations below. **Re-read the Official Rules page in your browser**: it returned HTTP 403 to my fetches, so I could not read it myself.

## Can be done by me, on request or already done
- Done: technical re-verification, judge guide, video script, CI changes, documentation and disclosure audit (see [EXECUTION_TRACKER.md](EXECUTION_TRACKER.md)).
- On request after you approve: merge, push and deploy; a final post-deploy smoke check; trimming the video script after your first take.
- Not mine to do: hook firing evidence, approvals, recording, publishing, submitting, eligibility declarations.

## Eligibility checklist
| Item | Status | Basis |
|---|---|---|
| Deadline 4 Dec 2026, 2:00 PM PT | **verified** | Devpost rules page, via search snippet |
| Project built during 30 Oct to 4 Dec | **verified** | First commit 22 Nov 2026. The earlier research repository (21 to 22 Nov) is also inside the period and is disclosed in [PRIOR_WORK.md](../PRIOR_WORK.md) |
| Resurrection category | your choice | Fit: legacy print-only systems revived with a safe integration |
| Public GitHub repository | **verified reachable** (HTTP 200 anonymously) | the repo URL in the submission |
| Visible open-source license | **verified** | `LICENSE` (MIT) in the repository root. Confirm GitHub shows it on the repo page |
| `/.kiro` at the repository root, not ignored | **verified on the branch**; **not yet on `main`** | `.gitignore` states it is never ignored; merge needed |
| Working application URL | **live but stale** | serves the earlier build until you deploy |
| Demo video under 3 minutes, public on YouTube | **yours to do** | Under-3-minute and judges-need-not-watch-further come from a 2025 write-up of the rules; re-check 2026 |
| Kiro usage write-up | drafted | [SUBMISSION_DRAFT.md](SUBMISSION_DRAFT.md); reports hooks as not IDE-observed |
| Blog Prize, Social Blitz | optional, yours to publish | requirements as in the drafts; re-check on the rules page |
| Best Student Project | **unknown: only you can say** | needs every team member to be a student. I have claimed nothing |
| Ghost of Kiroween Past, Best Startup, Kiro Crew apps | **do not claim** unless they are true for you | no evidence in this repository |
| Judging access through 29 Jan 2027 | your responsibility | do not push breaking changes to `main` or disable Pages |

## A1. Kiro credits: REDEEMED (2 Dec, confirmed by you). Nothing further needed
- **Status:** request made. Credits usually arrive within 48 business hours. When the code arrives, redeem it at app.kiro.dev and check the usage dashboard for the "kiroween" prefix. Then start A2 straight away.

### Original instructions (kept for reference)
- **Why:** the Official Rules have a Stage One pass/fail check ("reasonably applies the required tools"), say "Insufficient use of Kiro will result in disqualification", and give **20% of the score** to "How thoroughly and skillfully does the project use Kiro?". Kiro has written the spec and tasks 1–4.1; there is still **no steering and no hooks** in `/.kiro`. More Kiro work is the largest available score gain, and it needs credits.
- **How:**
  1. Open kiroween.devpost.com/resources and select "Request your Kiro credits here".
  2. You need your Kiro user ID. Your Devpost profile name must match your government ID exactly; ID verification is done by Didit.
  3. If you already requested, check your email for the verification or code.
- **Expected result:** 4,000 credits within 48 business hours. **Redeem by Fri 4 Dec**, at app.kiro.dev, by opening the code URL.
- **Also check:** your Kiro usage dashboard. If your monthly allowance resets at the start of the month, you may already have credits again.
- **Blocks:** everything in [KIRO_RESUMPTION_PLAN.md](KIRO_RESUMPTION_PLAN.md).
- **Can Claude Code continue without it?** Yes, on all non-Kiro work. The Kiro work cannot be done by anyone but you, in Kiro.

## A2. Do the Kiro sessions: DONE on 2 Dec (K1 steering, K2 hooks, K3 `ai-repair-loop`); see KIRO_RESUMPTION_PLAN.md
- **Why:** the 20% criterion and the Stage One check (see A1).
- **How:** follow [KIRO_RESUMPTION_PLAN.md](KIRO_RESUMPTION_PLAN.md), in this order:
  1. **K1, steering:** about 30 minutes.
  2. **K2, hooks:** about 45 minutes.
  3. **K3, a spec for the AI repair loop:** 1–3 hours.
  - Commit Kiro's outputs as they are produced. **Tell Claude Code that you are doing K3**, so it doesn't build the same feature.
- **Blocks:** an honest, strong Kiro write-up.
- **Can Claude Code continue without it?** Yes.

## A3. Review and approve merging and deploying `redesign/product-experience` (by Thu 3 Dec, 18:00 IST)
- **Why:** the live site still serves the pre-redesign build (`5cad312`). Judges will see whatever is on `main`, and **judging runs until 29 Jan 2027**, so `main` must stay working afterwards.
- **How:** review locally (`npm run build && npm run preview -w packages/app`, plus `npm run capture`), then tell Claude Code "merge and deploy". The merge, push and live verification are then done for you.
- **Blocks:** the video (record against the live, final version).

## A4. Record and upload the demo video (Thu 3 Dec)
- **Rules:**
  - under 3 minutes;
  - public on YouTube;
  - shows the project working on the device it was built for;
  - no copyrighted music.
- **How:**
  1. Follow docs/DEMO_SCRIPT.md, light theme, 1440×900.
  2. Include the terminal `nc` segment and a Kiro segment. In the Kiro segment, show only what Kiro really did.
  3. Use your own voice, or captions.
- **Can Claude Code help?** Yes, by polishing the script and checking the timing. It cannot record or upload.

## A5. Finish and submit on Devpost (by Fri 4 Dec, ideally Thu night IST)
- **Fields:**
  - category: **Resurrection**;
  - repo URL;
  - live URL;
  - description;
  - video URL;
  - the Kiro write-up (every bullet, truthfully).
- **How:** Claude Code will update docs/SUBMISSION_DRAFT.md after A2 and A3. You paste it into Devpost and submit. Do not leave it to the last hours: 2:00 PM PT is 03:30 IST on Saturday.

## A6. Decide on bonus prizes (any time before submission)
- **Best Student Project, Resurrection:** only if **every** team member is a student (needs proof of enrolment).
- **Ghost of Kiroween Past:** only if you registered for Kiroween 2025.
- **Social Blitz:** a post that starts with `#KiroweenHackathon26`, about Kiro, published during the period. About 20 minutes.
- **Bonus Blog:** a public post on a third-party platform about Kiro and the project, mentioning Kiroween 2026. 2–3 hours; Claude Code can draft it for you to edit and publish.
- **Do not claim Best Startup** unless you are actually a startup founder.

## A7. Keep the live demo up through judging (16 Dec 2026 – 29 Jan 2027)
- Do not push breaking changes to `main` after submission.
- Do not disable GitHub Pages.

## A8. Hook evidence inside Kiro (status 3 Dec 2026)
- **Observed (Kiro's own records):** core-safety fired 17 times and release-readiness 30 times on 2 Dec. `node scripts/hooks/evidence.mjs --kiro` reproduces this on your machine.
- **Not observed:** the honesty guard (Kiro's agent never wrote a frontend `.tsx` file with its file tools) and the UserPromptSubmit failure report (Kiro keeps no record of it, and its text never appears in a user turn).
- **Not possible as previously written:** an editor save did not fire a `PostFileSave` hook in our test, and we found no code path in Kiro 1.5.49 that would.
- **Exact steps** for the remaining verification are in [docs/KIRO_HOOKS.md](KIRO_HOOKS.md), section "Remaining manual verification". Do not claim a hook beyond what that page shows.

## A9. Review the AI repair loop evidence and decide how to show it (before the video)
- **Read:** [docs/AI_REPAIR_LOOP.md](AI_REPAIR_LOOP.md). It records one live run, an honest finding (the model broadened four patterns beyond the fix) and the limits.
- **Decide:** whether the video shows the CLI run (a replay with `--mock-provider` is safe and instant), and whether to build the optional in-app replay panel (task 14, not built).
- **Refresh:** docs/SUBMISSION_DRAFT.md and the blog and social drafts still describe the Kiro work as it stood on 1 Dec. They need updating from PRIOR_WORK.md, KIRO_HOOKS.md and AI_REPAIR_LOOP.md before you paste anything into Devpost.
- **Merge and deploy:** nothing from the redesign branch or from this work has been pushed, merged or deployed.
