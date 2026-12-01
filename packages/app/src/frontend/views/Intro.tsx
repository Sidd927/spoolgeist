import { href } from "../router.js";
import type { Processed } from "./Desk.js";

/** First screen: what Spoolgeist is, in the place where the work happens. */
export function Intro({ processed }: { processed: Processed[] }) {
  const count = (s: string) => processed.filter((p) => p.result.state === s).length;
  return (
    <div className="intro">
      <h1>Every line of a legacy printout, explained or refused.</h1>
      <p className="lede">
        Old lab systems often can only print. Spoolgeist reads those printouts with rules that an AI drafts once, a gate tries to break, and a
        named person approves. After that, every printout is read with no AI, and anything the rule cannot explain stops the report instead of
        slipping through.
      </p>

      <p className="intro-mobile-link">Pick a printout below, or read <a href={href("how-it-works")}>how it works</a>.</p>

      <ol className="how" aria-label="How a layout becomes trusted">
        <li><h2>AI proposes</h2><p>For an unfamiliar layout, a model drafts a parsing rule once. Its output is treated as untrusted.</p></li>
        <li><h2>The gate checks</h2><p>Dozens of tampered copies of the printout are thrown at the draft. Each must be refused or flagged.</p></li>
        <li><h2>A person approves</h2><p>Approval is signed with a name and bound to the rule&apos;s exact content. Any edit voids it.</p></li>
        <li><h2>No AI from then on</h2><p>Every printout of that layout is read deterministically, and every line is accounted for.</p></li>
      </ol>

      <div className="try-block">
      <h2 style={{ fontSize: "var(--t-lg)" }}>Start with one of these</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        The queue holds {processed.length} synthetic printouts: {count("accepted")} accepted, {count("refusal")} refused, {count("review")} for review and {count("layout-mismatch")} in a layout no rule knows yet.
      </p>
      <div className="try">
        <a href={href("jobs/cbc-whisper")}><strong>A tampered printout</strong><span>Two words added to a result line. A search-based parser would still read the value.</span></a>
        <a href={href("jobs/cbc-clean")}><strong>A clean printout</strong><span>Accepted with zero AI calls. Select a result to see the exact characters it came from.</span></a>
        <a href={href("jobs/lipid-unknown")}><strong>An unfamiliar layout</strong><span>Nothing is read from it. Teach Spoolgeist the layout and approve the rule yourself.</span></a>
      </div>
      </div>
    </div>
  );
}
