# Design research for the story-led redesign (1 Dec 2026)

## Sources and licence
- **getdesign.md** (maintained by VoltAgent) catalogues 500+ "DESIGN.md" analyses of public marketing websites. The free set (~90 files) is mirrored in **`VoltAgent/awesome-design-md`**, which is MIT-licensed. I checked the licence in the GitHub API on 1 Dec 2026; the files come from commit `fcc70284932276d085f01ef9f83edde90b1258cb`.
- The paid parts (DESIGN.md Pro, Catalog Pass, private files) were not used.
- We did not run the site's `npx getdesign` installer. It executes a third-party package, and the same files are available as plain markdown.
- 18 files read on 22 Nov are preserved, unmodified, in the research repository (`project-transition/design-references/`, with the MIT licence). The earlier comparison is in `project-transition/26_GETDESIGN_RESEARCH.md`.
- Read in full for this round, because the brief now stresses story and first impression: **Stripe, Framer, Resend, Linear**.
- **Caveat stated by the catalogue itself:** each file interprets a company's *marketing site*. None is a guide to a verification workflow. We use them for principles only. No logos, brand colours, proprietary fonts or layouts are copied.

## What each reference contributed

| Reference | Principle examined | Decision |
|---|---|---|
| Stripe | "Pair every feature explanation with a composited product UI mockup; the argument is *look at the actual product*." Tabular numerals for figures. | **Adopted and strengthened.** Our engine runs in the browser, so story panels show the *real* engine on real synthetic printouts, not mockups. Tabular numerals were already used. Gradient mesh, indigo pills and Sohne-300 display were **rejected** as brand signatures. |
| Linear | The product UI is the protagonist; the marketing chrome is a frame for the app. One accent; no atmospheric gradients. | **Adopted:** the overview is built from live product components. A dark-only theme was **rejected**: a laboratory context favours light, and both themes are kept. |
| Resend | "Code-story splits": narrative left, artifact right. White document cards "framed like print insets" on a dark canvas. Hairlines instead of shadows. | **Adopted.** Story chapters are narrative and artifact splits, and the hero sets the light printout as an inset on a dark "spool room" band. Glows, pure black and the licensed serif were **rejected**. |
| Framer | Motion-first storytelling; one signal colour. | **Principle adopted, style rejected.** Motion only explains real cause and effect (scanning, a gate case resolving, a check passing). No poster type, pills or gradient cards. |
| IBM Carbon, OpenCode, Warp (22 Nov) | Square structure and hairlines; the mono document surface; warm dark neutrals. | **Kept** from the existing system. |
| Sentry, Dell 1996, Nintendo 2001 | Mascots; period web styling. | **Rejected** for the product, as before. |

## Resulting decisions
1. **An overview page that argues by demonstration.** Each chapter is one claim plus the live component that proves it:
   - a search-based extractor next to Spoolgeist on the same tampered line;
   - the line-accounting printout;
   - the recorded AI draft;
   - the gate's mutation matrix;
   - the zero-AI repeat.
2. **A guided demo** that walks the real workspace in five stops. It does not show a slideshow.
3. **Motion replays real decisions.** The engine's verdict exists before any animation runs, and every replay is labelled with the actual run time. Reduced-motion users get the result immediately.
4. **No new runtime dependencies.** CSS and the Web Animations features of the platform are enough. A motion library would add weight without adding meaning.
