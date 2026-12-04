import { href } from "../router.js";
import { startTour } from "./Tour.js";
import type { Processed } from "./Desk.js";

/** The workspace with nothing selected: what is in the queue and where to start. */
export function Intro({ processed }: { processed: Processed[] }) {
  const count = (s: string) => processed.filter((p) => p.result.state === s).length;
  return (
    <div className="intro">
      <h1>Choose a printout to check</h1>
      <p className="lede">
        The queue holds {processed.length} printouts: {count("accepted")} accepted, {count("refusal")} refused, {count("review")} waiting for review and {count("layout-mismatch")} in a layout no rule knows yet.
        Each one is checked against the rules in use in this browser.
      </p>
      <p className="intro-mobile-link">Pick a printout below, or <button className="linklike" onClick={() => startTour()}>take the guided demo</button>.</p>
      <div className="try-block">
        <div className="try">
          <a href={href("jobs/cbc-whisper")}><strong>A tampered printout</strong><span>Two words added to a result line. Refused, with the line marked.</span></a>
          <a href={href("jobs/cbc-clean")}><strong>A clean printout</strong><span>Accepted with zero AI calls. Every value traces to its characters.</span></a>
          <a href={href("jobs/lipid-unknown")}><strong>An unfamiliar layout</strong><span>Nothing is read. Teach Spoolgeist the layout and approve it yourself.</span></a>
        </div>
        <p className="small muted" style={{ marginTop: 16 }}>New here? <button className="linklike" onClick={() => startTour()}>Take the 3-minute guided demo</button>, or read the <a href={href("")}>overview</a>.</p>
      </div>
    </div>
  );
}
