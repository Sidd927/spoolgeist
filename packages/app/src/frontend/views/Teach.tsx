import { useMemo, useState } from "react";
import { compileExpression, parseRuleProposal, runExpression, type RuleRecord, type ValidationResult } from "@spoolgeist/core";
import { FieldDeclarationsEditor, toDeclarations, toOptional, type DeclState } from "../components/FieldDeclarationsEditor.js";
import { useApp } from "../context.js";
import { RECORDINGS, type DraftRecording } from "../demo/recordings.js";
import { LIPID_ONBOARD } from "../demo/samples.js";
import { approveRecord, declareRecordFields, draftFromRecording, runGate } from "../state.js";
import { href } from "../router.js";
import { Printout } from "../components/Printout.js";
import { GateReport } from "../components/GateReport.js";
import { RuleSummary } from "../components/RuleSummary.js";
import { RuleTag, fmtDate, shortHash } from "../components/status.js";
import { IconBack, IconCheck } from "../components/icons.js";
import { shortLayoutName } from "../rule-edits.js";

type Step = "draft" | "check" | "approve" | "done";
const STEPS: { id: Step; label: string }[] = [
  { id: "draft", label: "AI drafts a rule" },
  { id: "check", label: "Gate checks it" },
  { id: "approve", label: "You approve it" },
  { id: "done", label: "In use" },
];

/** A recording is offered only if the rule it drafted actually recognises this printout. */
function findRecording(lines: readonly string[]): DraftRecording | undefined {
  const text = lines.join("\n");
  return Object.values(RECORDINGS).find((rec) => {
    const p = parseRuleProposal(rec.responseText);
    if (!p.rule) return false;
    try {
      return runExpression(compileExpression(p.rule.layoutMatchExpression), text) !== null;
    } catch {
      return false;
    }
  });
}

export function Teach({ jobId }: { jobId: string | null }) {
  const app = useApp();
  const job = jobId ? app.jobs.find((j) => j.id === jobId) : undefined;
  const lines = job?.lines ?? LIPID_ONBOARD;
  const recording = useMemo(() => findRecording(lines), [lines]);
  const [draft, setDraft] = useState<RuleRecord | null>(null);
  const [gate, setGate] = useState<ValidationResult | null>(null);
  const [active, setActive] = useState<RuleRecord | null>(null);
  const [step, setStep] = useState<Step>("draft");
  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reached: Record<Step, boolean> = { draft: true, check: !!draft, approve: !!gate?.passed, done: !!active };
  const existing = recording && app.state.records.find((r) => r.status === "active" && r.rule.layoutId === recording.layoutId);
  const nextJob = recording?.layoutId === "lipid" ? "lipid-repeat" : null;
  const clean = gate?.cases.find((c) => c.caseId === "LS-00")?.observedResult;

  const doDraft = () => {
    if (!recording) return;
    setDrafting(true);
    window.setTimeout(() => {
      const d = draftFromRecording(app.state, recording, app.now());
      if (d.draft) {
        app.setState(d.state);
        setDraft(d.draft);
        setGate(null);
      } else setError("The recorded proposal did not parse: " + d.errors.join("; "));
      setDrafting(false);
    }, 600);
  };
  // (D54, Claude Code, 4 Dec 2026) the NAMED reviewer declares which parts of the printout change from one printout to the next.
  const [decl, setDecl] = useState<Record<string, DeclState>>({});
  const [optional, setOptional] = useState<Record<string, boolean>>({});
  const doGate = () => {
    if (!draft) return;
    let rec = draft;
    let st = app.state;
    const { declarations, errors } = toDeclarations(draft.rule, lines, decl);
    const opt = toOptional(optional);
    if (errors.length) return setError(errors.join("; "));
    const decides = Object.keys(declarations).length > 0 || opt.length > 0;
    if (decides && name.trim().length < 3) return setError("Type your name before declaring what varies or what may be missing: you will approve what you decide.");
    if (JSON.stringify(declarations) !== JSON.stringify(rec.fieldDeclarations ?? {}) || JSON.stringify(opt) !== JSON.stringify(rec.optionalConfirmed ?? []) || (decides && rec.fieldDeclarationsBy !== name.trim())) {
      try {
        const d = declareRecordFields(st, rec, declarations, name.trim() || "nobody (no field declared)", app.now(), opt);
        st = d.state;
        rec = d.record;
      } catch (e) {
        return setError((e as Error).message);
      }
    }
    setError(null);
    const g = runGate(st, rec, lines, app.now());
    app.setState(g.state);
    setDraft(g.record);
    setGate(g.result);
  };
  const doApprove = () => {
    if (!draft) return;
    try {
      const a = approveRecord(app.state, draft, name, `Synthetic ${draft.rule.layoutName} printouts only. Not for clinical use.`, app.now());
      app.setState(a.state);
      setDraft(a.record);
      setActive(a.record);
      setStep("done");
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="page">
      <a className="btn btn-quiet btn-sm" style={{ marginLeft: -12 }} href={job ? href("jobs/" + job.id) : href("layouts")}><IconBack />{job ? job.title : "Layouts"}</a>
      <div className="page-head">
        <div>
          <h1>Teach Spoolgeist a new layout</h1>
          <p className="muted measure">This is the only place an AI is involved. What it drafts cannot read a single printout until the gate has tried to break it and you have approved it by name.</p>
        </div>
      </div>

      <div className="flow">
        <section className="flow-paper" aria-label="Sample printout">
          <h2 style={{ fontSize: "var(--t-md)", marginBottom: 8 }}>{clean ? "How the draft reads this printout" : "The printout to learn from"}</h2>
          <Printout lines={lines} result={clean} annotate={!!clean} label="Sample printout for the new layout" />
          {!job && <p className="small muted" style={{ marginTop: 8 }}>Using the synthetic lipid profile sample.</p>}
          {clean && <p className="small muted" style={{ marginTop: 8 }}>A preview from the gate&apos;s clean-sample case. It is not a released result.</p>}
        </section>

        <section aria-label="Steps">
          <ol className="steps">
            {STEPS.map((s, i) => {
              const done = (s.id === "draft" && !!draft) || (s.id === "check" && !!gate?.passed) || (s.id === "approve" && !!active) || (s.id === "done" && !!active);
              const failed = s.id === "check" && gate && !gate.passed;
              return (
                <li key={s.id} className={failed ? "failed" : done ? "done" : undefined}>
                  <button disabled={!reached[s.id]} aria-current={step === s.id ? "step" : undefined} onClick={() => setStep(s.id)}>
                    <span className="sn" aria-hidden="true">{done ? "✓" : failed ? "!" : i + 1}</span>
                    <span className="sl">{s.label}</span>
                    {done && <span className="sr-only">(done)</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          {error && <p className="callout is-bad" role="alert" style={{ marginBottom: 16 }}>{error}</p>}

          {step === "draft" && (
            <div className="stack">
              {existing && !draft && (
                <p className="callout is-ok">This layout already has an active rule ({shortLayoutName(existing.rule.layoutName)}, version {existing.rule.layoutVersion}). A new draft sits beside it; the active rule keeps working until a new version is approved.</p>
              )}
              {!recording ? (
                <div className="callout">
                  <p>No recorded AI draft exists for this printout. The hosted demo never calls an AI model live, so it can only replay recordings made with the real model.</p>
                  <p style={{ marginTop: 8 }}>Live AI drafting is not part of this build. The demo&apos;s drafts were recorded once with <code>scripts/record-drafts.ts</code> (see the README).</p>
                </div>
              ) : !draft ? (
                <div className="panel panel-pad stack">
                  <p>
                    The exact prompt below was sent once to <span className="mono">{recording.aiModel}</span>. Here its response is a recorded real model response, captured {fmtDate(recording.capturedAt)}, replayed without any network call.
                  </p>
                  <details className="disclose"><summary>Read the prompt (sha256 {shortHash(recording.promptHash)})</summary><pre className="code">{recording.prompt}</pre></details>
                  <div><button className="btn btn-primary" onClick={doDraft} disabled={drafting} aria-busy={drafting}>{drafting ? "Replaying the recorded response…" : "Draft a rule with AI"}</button></div>
                </div>
              ) : (
                <div className="panel">
                  <div className="panel-head">
                    <h2>The AI&apos;s draft</h2>
                    <RuleTag status={draft.status} />
                  </div>
                  <div className="panel-pad stack">
                    <p className="small muted">Parsed from untrusted model output. Until it passes the gate and is approved, it cannot read any printout.</p>
                    <RuleSummary rule={draft.rule} />
                    <details className="disclose"><summary>Raw model response, unedited</summary><pre className="code">{recording.responseText}</pre></details>
                    <div className="row"><button className="btn btn-primary" onClick={() => setStep("check")}>Continue to the gate</button></div>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === "check" && draft && (
            <div className="stack">
              {!gate ? (
                <div className="panel panel-pad stack">
                  <p>The gate builds dozens of tampered copies of the printout: words appended to every line, a foreign line, values and units swapped, results removed or doubled, other layouts. The draft must refuse or flag every one, and still accept the clean printout.</p>
                  <FieldDeclarationsEditor rule={draft.rule} lines={lines} value={decl} onChange={setDecl} name={name} onName={setName} optional={optional} onOptional={setOptional} />
                  <div><button className="btn btn-primary" onClick={doGate}>Run the gate</button></div>
                </div>
              ) : (
                <div className="panel" role="status" aria-live="polite">
                  <div className="panel-head">
                    <h2>{gate.passed ? "The draft survived every attack" : "The draft failed the gate"}</h2>
                    <RuleTag status={draft.status} />
                  </div>
                  <GateReport result={gate} compact sample={lines} />
                  <div className="panel-pad" style={{ borderTop: "1px solid var(--line)" }}>
                    {gate.passed
                      ? <button className="btn btn-primary" onClick={() => setStep("approve")}>Continue to approval</button>
                      : <p className="callout is-bad">A rule that fails the gate cannot be approved. It stays a draft and reads nothing.</p>}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === "approve" && draft && gate?.passed && !active && (
            <div className="slip">
              <div className="slip-head">
                <h2>Approve {shortLayoutName(draft.rule.layoutName)}, rule version {draft.rule.layoutVersion}</h2>
                <p className="hash" style={{ marginTop: 4 }}>content sha256 {draft.contentHash}</p>
              </div>
              <div className="slip-body">
                <div className="two-col">
                  <div>
                    <h3 style={{ fontSize: "var(--t-sm)" }}>Approving means</h3>
                    <ul>
                      <li>This rule reads every future printout of this layout, with no AI.</li>
                      <li>You have seen it pass {gate.cases.length} of {gate.cases.length} gate cases.</li>
                      <li>Your name is recorded against this exact content.</li>
                    </ul>
                  </div>
                  <div>
                    <h3 style={{ fontSize: "var(--t-sm)" }}>It does not mean</h3>
                    <ul>
                      <li>The rule is correct for every possible printout.</li>
                      <li>It has been tested on real patient data. It has not.</li>
                      <li>Later edits are covered. Any change voids this approval.</li>
                    </ul>
                  </div>
                </div>
                <p className="small muted">Scope: synthetic {draft.rule.layoutName} printouts only. Not for clinical use.</p>
                <label className="field">
                  <span>Your name</span>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} placeholder="For example, A. Reviewer" />
                </label>
                <label className="check">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                  <span>I have read what the gate does not prove, and I approve this rule for the stated scope.</span>
                </label>
                <div className="row">
                  <button className="btn btn-primary" disabled={!name.trim() || !ack} onClick={doApprove}>Approve and put in use</button>
                  {(!name.trim() || !ack) && <span className="small muted">Enter your name and confirm to continue.</span>}
                </div>
              </div>
            </div>
          )}

          {step === "done" && active && (
            <div className="panel" role="status">
              <div className="panel-head"><h2 className="row" style={{ gap: 8 }}><span className="is-ok-fg"><IconCheck /></span>{shortLayoutName(active.rule.layoutName)} is now read with no AI</h2><RuleTag status={active.status} /></div>
              <div className="panel-pad stack">
                <p>Approved by {active.approvalRecord?.approvedBy}. Every printout of this layout in the queue is now checked by this rule alone. The AI is not consulted again.</p>
                <div className="row">
                  {nextJob && <a className="btn btn-primary" href={href("jobs/" + nextJob)}>Open the next patient&apos;s printout</a>}
                  <a className="btn" href={href("layouts/" + active.rule.layoutId)}>See the rule</a>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
