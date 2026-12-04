import { LIMITS, LIMITATIONS_DISCLAIMER } from "@spoolgeist/core";
import { href } from "../router.js";

export function HowItWorks() {
  return (
    <div className="page-narrow prose">
      <h1>How Spoolgeist works, and what it is not</h1>
      <p className="callout is-bad" style={{ marginTop: 24 }}>
        <strong>Synthetic data only.</strong> Every printout, identifier and value here is invented. Spoolgeist is a hackathon prototype. It is not a medical device, has no clinical validation or certification, and must not be used with real patient data.
      </p>

      <h2>The idea</h2>
      <p>Many laboratory systems still in service can only print their results. Spoolgeist reads those printouts. For each layout, an AI drafts a parsing rule once. The rule must survive an adversarial gate and a named person&apos;s approval. After that, every printout of that layout is read deterministically with no AI, and any line the rule cannot fully explain stops the report.</p>

      <h2>The trust model</h2>
      <div className="principles">
        <div><h3>AI proposes</h3><p>Model output is parsed as untrusted text. Status or approval fields it might contain are ignored, and the result is only ever a draft.</p></div>
        <div><h3>Deterministic systems verify</h3><p>The gate replays dozens of tampered variants. The engine checks every printout against the approved rule, the same way every time.</p></div>
        <div><h3>Humans approve</h3><p>Approval needs a typed name and is bound to the rule&apos;s SHA-256 content hash. The hash is recomputed on every run, so an edited rule stops working.</p></div>
        <div><h3>Unexplained data remains visible</h3><p>A line no rule explains is never dropped. It refuses the printout and is shown in the margin with the ghost.</p></div>
      </div>

      <h2>What the engine guarantees, and tests</h2>
      <ul>
        <li>Every line must match an approved pattern from its first character to its last. A partial match does not count.</li>
        <li>Before matching, a captured printout is normalised only in ways that cannot change what it says: Windows line endings, trailing spaces and page-eject form feeds. Each change is reported with the printout. Anything inside a line, such as a tab, a control character or a look-alike digit, is kept and refused.</li>
        <li>A fixed line such as a patient identifier may repeat only word for word. A second, different one sends the printout to a person.</li>
        <li>An unexplained line, a value that is not a plain number, a changed unit or a missing required result refuses the whole printout.</li>
        <li>A result printed twice, or one outside its plausible range, goes to a person and is never released automatically.</li>
        <li>Values stay the exact printed text. Range checks compare decimals exactly, with no floating point.</li>
        <li>Rule patterns run on RE2 (re2js), which matches in linear time and has no backreferences or lookarounds.</li>
        <li>Limits: at most {LIMITS.maxLines} lines, {LIMITS.maxLineLength} characters per line and {LIMITS.maxChars} characters in total. A per-printout time budget is checked between lines; it is not a hard, pre-emptive timeout.</li>
        <li>Reading a printout makes zero AI calls. The result type cannot even express another number.</li>
      </ul>

      <h2>Your data in this demo</h2>
      <ul>
        <li>Everything runs in your browser. Nothing you paste or approve leaves it, and there are no accounts, analytics or third-party requests.</li>
        <li>Rules, approvals and pasted printouts are kept in this browser&apos;s local storage. They are a demonstration, not an audit trail: anyone can edit their own browser storage. Stored rules are re-hashed on load, and edited ones are invalidated.</li>
        <li>The hosted demo replays <strong>recorded</strong> real model responses. It makes no live AI calls. This build has no live drafting path; the drafts were recorded once with <code>scripts/record-drafts.ts</code>.</li>
        <li>Two layouts are pre-approved by a clearly labelled demo seed, so you can start reading printouts straight away.</li>
      </ul>

      <h2>Known limitations</h2>
      <ul>
        <li>{LIMITATIONS_DISCLAIMER}</li>
        <li>Fields a rule declares as variable (identifiers, dates, reference ranges) are accepted with any value of the declared shape. The gate does not alter them.</li>
        <li>The gate can only test the units and ranges a rule declares.</li>
        <li>Only plain-text printouts are handled. Real print streams (PCL, PostScript, code pages) and printer-port capture are out of scope for this build.</li>
      </ul>

      <h2>How it was built</h2>
      <p>The specification (requirements, design, task plan) and the first implementation tasks were produced with <strong>Kiro</strong>, and they are kept in <code>/.kiro</code>. When the Kiro credits ran out, development continued with <strong>Claude Code</strong>. Claude Code&apos;s commits say so in their messages; Kiro&apos;s task commits match the execution history Kiro wrote to <code>/.kiro</code>. <code>PRIOR_WORK.md</code> has the full development log.</p>
      <p><a href={href("queue")}>Open the workspace</a></p>
    </div>
  );
}
