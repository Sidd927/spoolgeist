# Actions only you can take

**Maintained by:** Claude Code. **Last updated:** 1 Dec 2026, 12:05 IST (30 Nov, 22:35 PT).

**Deadline:** submissions close **Fri 4 Dec 2026, 2:00 PM PT** (Sat 5 Dec, 03:30 IST). There are no extensions.

**Sources:** kiroween.devpost.com (Overview, Rules and Resources tabs), read on 1 Dec 2026.

Items are ordered by urgency. "Blocks" says what cannot happen until the item is done.

## A1. Kiro credits: REQUESTED (confirmed by you on 1 Dec). Next: redeem the code by Fri 4 Dec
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

## A2. Do the Kiro sessions (Tue 1 – Wed 2 Dec)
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
