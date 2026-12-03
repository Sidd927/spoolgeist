import { useState } from "react";
import type { RuleRecord, RuleStatus } from "@spoolgeist/core";
import { useApp } from "../context.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { approveRecord, declareRecordFields, exportRules, modifyRecord, MIGRATION_REASONS, reReview, revokeRecord, runGate, seedState } from "../state.js";
import { FieldDeclarationsEditor, toDeclarations, toOptional, type DeclState } from "../components/FieldDeclarationsEditor.js";
import { href } from "../router.js";
import { RULE, RuleTag, fmtDate, shortHash } from "../components/status.js";
import { RuleSummary } from "../components/RuleSummary.js";
import { Dialog } from "../components/Dialog.js";
import { IconBack, IconPlus } from "../components/icons.js";
import { loosenOnePattern, shortLayoutName } from "../rule-edits.js";

type Pending = { kind: "revoke" | "approve" | "loosen" | "reset"; record?: RuleRecord } | null;

/** Where a record sits on draft → checked → approved → in use, and where it stopped. */
function Lifecycle({ status }: { status: RuleStatus }) {
  const order = ["draft", "checked", "approved", "in use"];
  const reachedIdx = { draft: 0, "validation-failed": 0, validated: 1, approved: 2, active: 3, invalidated: 3, revoked: 3 }[status];
  const stoppedAt = status === "validation-failed" ? 1 : status === "revoked" || status === "invalidated" ? 3 : -1;
  return (
    <ol className="lifecycle" aria-label={`Lifecycle: ${RULE[status].word}`}>
      {order.map((s, i) => (
        <li key={s} className={[i <= reachedIdx && i !== stoppedAt ? "reached" : "", i === reachedIdx && stoppedAt < 0 ? "current" : "", i === stoppedAt ? "stopped" : ""].join(" ")}>
          {i === stoppedAt ? (status === "validation-failed" ? "failed checks" : status) : s}
        </li>
      ))}
    </ol>
  );
}

export function Layouts({ layoutId }: { layoutId: string | null }) {
  const app = useApp();
  const [pending, setPending] = useState<Pending>(null);
  const [who, setWho] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [decl, setDecl] = useState<Record<string, Record<string, DeclState>>>({});
  const [declName, setDeclName] = useState("");
  const [optional, setOptional] = useState<Record<string, Record<string, boolean>>>({});

  const byLayout = new Map<string, RuleRecord[]>();
  for (const r of app.state.records) byLayout.set(r.rule.layoutId, [...(byLayout.get(r.rule.layoutId) ?? []), r]);
  const layouts = [...byLayout.entries()].map(([id, recs]) => ({ id, recs: [...recs].reverse(), active: recs.find((r) => r.status === "active") }));
  const sel = layouts.find((l) => l.id === layoutId);

  const sample = (r: RuleRecord) => LAYOUT_SAMPLES[r.rule.layoutId as keyof typeof LAYOUT_SAMPLES]?.lines;

  const confirm = () => {
    const name = who.trim();
    const p = pending;
    if (!p) return;
    try {
      if (p.kind === "reset") {
        app.setState(seedState());
        setNote("The demo was reset to its two seeded layouts.");
      } else if (p.kind === "revoke" && p.record && name) {
        app.setState(revokeRecord(app.state, p.record, name, "revoked from the layouts page", app.now()));
        setNote(`Revoked. ${shortLayoutName(p.record.rule.layoutName)} printouts are now unrecognised; no fallback rule was put in use.`);
      } else if (p.kind === "approve" && p.record && name) {
        app.setState(approveRecord(app.state, p.record, name, `Synthetic ${p.record.rule.layoutName} printouts only. Not for clinical use.`, app.now()).state);
        setNote(`Approved by ${name} and put in use.`);
      } else if (p.kind === "loosen" && p.record) {
        const e = loosenOnePattern(p.record.rule);
        if (!e) setNote("This rule has no fixed-text pattern to loosen.");
        else {
          app.setState(modifyRecord(app.state, p.record, e.rule, app.now(), `pattern ${e.index} loosened from "${e.before}" to "${e.after}" (demonstration)`).state);
          setNote(`Edited: one pattern now also accepts anything after "${e.before}". The rule's content changed, so its approval no longer applies and it is a draft again. This layout has no rule in use. Run the checks to see whether the gate notices.`);
        }
      } else return;
    } catch (e) {
      setNote((e as Error).message);
    }
    setPending(null);
  };

  return (
    <div className="page">
      <div className={`layouts${sel ? " has-detail" : ""}`}>
        <div className="layout-list">
          <div className="page-head" style={{ marginBottom: 16 }}>
            <div>
              <h1>Layouts</h1>
              <p className="muted small">Each printout layout Spoolgeist can read, and the rule that reads it.</p>
            </div>
          </div>
          <nav className="panel" aria-label="Layouts">
            {layouts.map((l) => {
              const head = l.active ?? l.recs[0]!;
              return (
                <a key={l.id} className="lrow" href={href("layouts/" + l.id)} aria-current={l.id === layoutId ? "page" : undefined}>
                  <strong>{shortLayoutName(head.rule.layoutName)}</strong>
                  <RuleTag status={head.status} />
                  <small>{l.active ? `Version ${l.active.rule.layoutVersion}, approved by ${l.active.approvalRecord?.approvedBy.replace(/ \(.*\)$/, "")}` : "No rule in use"}</small>
                </a>
              );
            })}
          </nav>
          <div className="row" style={{ marginTop: 16 }}>
            <a className="btn" href={href("layouts/new")}><IconPlus />Teach a new layout</a>
            <button className="btn btn-sm" onClick={() => {
              const blob = new Blob([JSON.stringify(exportRules(app.state, app.now()), null, 2) + "\n"], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "spoolgeist-rules.json";
              a.click();
              URL.revokeObjectURL(a.href);
              setNote("Exported the rules in use to spoolgeist-rules.json, for the local print listener (see the README). Each rule is re-verified against its hash when loaded.");
            }}>Export rules for the print listener</button>
            <button className="btn btn-quiet btn-sm" onClick={() => setPending({ kind: "reset" })}>Reset demo</button>
          </div>
        </div>

        <div className="layout-detail">
          {note && <p className="callout" role="status" style={{ marginBottom: 16 }}>{note}</p>}
          {!sel ? (
            <div className="panel panel-pad stack">
              <h2>Select a layout</h2>
              <p className="measure">A layout&apos;s rule moves through four stages: an AI <strong>drafts</strong> it, the gate <strong>checks</strong> it, a person <strong>approves</strong> it, and then it is <strong>in use</strong>. Changing a rule in any way sends it back to draft. Revoking it leaves the layout unrecognised.</p>
            </div>
          ) : (
            <div className="stack">
              <a className="btn btn-quiet btn-sm backlink" href={href("layouts")}><IconBack />Layouts</a>
              <h2>{sel.recs[0]!.rule.layoutName}</h2>
              {sel.recs.map((r, i) => {
                const ev = r.validationRunId ? app.state.validations[r.validationRunId] : undefined;
                return (
                  <article key={r.contentHash + i} className="panel" aria-label={`Rule version ${r.rule.layoutVersion}, ${RULE[r.status].word}`}>
                    <div className="panel-head">
                      <h3>Rule version {r.rule.layoutVersion}{r.history.some((e) => e.eventType === "modified") ? ", edited" : ""} <span className="hash">sha256 {shortHash(r.contentHash)}</span></h3>
                      <RuleTag status={r.status} />
                    </div>
                    <Lifecycle status={r.status} />
                    <p className="panel-pad small" style={{ paddingTop: 0 }}>{RULE[r.status].meaning}{r.invalidationReason ? ` Reason: ${r.invalidationReason}.` : ""}</p>
                    <dl className="facts" style={{ borderTop: "1px solid var(--line)" }}>
                      <dt>Drafted by</dt><dd>{r.proposalSource?.kind === "recorded-ai" ? `AI, ${r.proposalSource.model} (recorded ${r.proposalSource.recordedAt ? fmtDate(r.proposalSource.recordedAt) : ""})` : r.proposalSource?.kind ?? "unknown"}</dd>
                      <dt>Gate</dt><dd>{ev ? <a href={href("evidence/" + ev.runId)}>{ev.passed ? "Passed" : "Failed"}: {ev.cases.filter((c) => c.passed).length} of {ev.cases.length} cases</a> : "Not run for this content"}</dd>
                      <dt>Approval</dt><dd>{r.approvalRecord ? `${r.approvalRecord.approvedBy}, ${fmtDate(r.approvalRecord.approvedAt)}` : "None"}</dd>
                    </dl>
                    <div className="panel-pad" style={{ borderTop: "1px solid var(--line)" }}>
                      <details className="disclose"><summary>What this rule reads</summary><div style={{ marginTop: 12 }}><RuleSummary rule={r.rule} /></div></details>
                      <details className="disclose" style={{ marginTop: 8 }}><summary>History ({r.history.length} events)</summary>
                        <ol className="history">{[...r.history].reverse().map((e) => <li key={e.eventId}><time dateTime={e.timestamp}>{fmtDate(e.timestamp)}</time><span>{e.detail}</span></li>)}</ol>
                      </details>
                    </div>
                    <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
                      {r.status === "active" && <>
                        <button className="btn btn-danger btn-sm" onClick={() => { setWho(""); setPending({ kind: "revoke", record: r }); }}>Revoke</button>
                        <button className="btn btn-sm" onClick={() => setPending({ kind: "loosen", record: r })}>Simulate a careless edit</button>
                      </>}
                      {(r.status === "draft" || r.status === "validation-failed") && sample(r) && (
                        <FieldDeclarationsEditor rule={r.rule} lines={sample(r)!} value={decl[r.contentHash] ?? {}} onChange={(v) => setDecl({ ...decl, [r.contentHash]: v })} name={declName} onName={setDeclName} optional={optional[r.contentHash] ?? {}} onOptional={(v) => setOptional({ ...optional, [r.contentHash]: v })} />
                      )}
                      {(r.status === "draft" || r.status === "validation-failed") && sample(r) && (
                        <button className="btn btn-primary btn-sm" onClick={() => {
                          const { declarations, errors } = toDeclarations(r.rule, sample(r)!, decl[r.contentHash] ?? {});
                          if (errors.length) return setNote(errors.join("; "));
                          let st = app.state;
                          let rec = r;
                          const opt = toOptional(optional[r.contentHash] ?? {});
                          if (Object.keys(declarations).length > 0 || opt.length > 0 || Object.keys(r.fieldDeclarations ?? {}).length > 0 || (r.optionalConfirmed ?? []).length > 0) {
                            try {
                              const d = declareRecordFields(st, rec, declarations, declName.trim(), app.now(), opt);
                              st = d.state;
                              rec = d.record;
                            } catch (e) {
                              return setNote((e as Error).message);
                            }
                          }
                          const g = runGate(st, rec, sample(r)!, app.now());
                          app.setState(g.state);
                          setNote(g.result.passed ? "The gate passed. The rule still needs a named approval before it is used." : `The gate caught it: ${g.result.cases.filter((c) => !c.passed).length} case${g.result.cases.filter((c) => !c.passed).length === 1 ? "" : "s"} failed, so this rule cannot be approved.`);
                        }}>Run the gate</button>
                      )}
                      {r.status === "validated" && <button className="btn btn-primary btn-sm" onClick={() => { setWho(""); setPending({ kind: "approve", record: r }); }}>Approve…</button>}
                      {r.status === "invalidated" && MIGRATION_REASONS.has(r.invalidationReason ?? "") ? (
                        <>
                          <span className="small">{r.invalidationReason === "approval-predates-field-policy" ? "Approved before field policies existed, so it cannot run. Re-review it: declare what varies, run the gate, approve." : r.invalidationReason === "approval-predates-current-semantics" ? "Approved under an earlier grammar or line-role version, so it cannot run. Re-review it: confirm what varies and what may be missing, run the gate, approve." : "Not a line template under the current engine, so it cannot run. Draft or repair a new version."}</span>
                          {r.invalidationReason !== "rule-not-a-line-template" && <button className="btn btn-primary btn-sm" onClick={() => { try { app.setState(reReview(app.state, r, app.now()).state); setNote("A new draft of the same rule was created. Declare what varies, run the gate, then approve it."); } catch (e) { setNote((e as Error).message); } }}>Re-review</button>}
                        </>
                      ) : r.status === "revoked" || r.status === "invalidated" ? <span className="small muted">No actions: this version is retired.</span> : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog open={!!pending} onClose={() => setPending(null)}
        title={pending?.kind === "revoke" ? "Revoke this rule?" : pending?.kind === "approve" ? "Approve this rule?" : pending?.kind === "loosen" ? "Simulate a careless edit?" : "Reset the demo?"}
        actions={<>
          <button className="btn" onClick={() => setPending(null)}>Cancel</button>
          <button className={pending?.kind === "revoke" || pending?.kind === "reset" ? "btn btn-danger" : "btn btn-primary"}
            disabled={(pending?.kind === "revoke" || pending?.kind === "approve") && !who.trim()} onClick={confirm}>
            {pending?.kind === "revoke" ? "Revoke" : pending?.kind === "approve" ? "Approve and put in use" : pending?.kind === "loosen" ? "Make the edit" : "Reset"}
          </button>
        </>}>
        {pending?.kind === "revoke" && <p>Printouts of this layout will no longer be recognised. Nothing takes its place until a new rule is approved.</p>}
        {pending?.kind === "approve" && <p>Approval binds this exact content and its passing gate run. Any later change voids it.</p>}
        {pending?.kind === "loosen" && (
          <p>This demonstration changes one fixed-text pattern so it also accepts anything printed after it, the kind of edit that would let tampered text through. Spoolgeist voids the approval as soon as the content changes. You can then run the gate to see whether it catches the loosened pattern.</p>
        )}
        {pending?.kind === "reset" && <p>All rules and approvals made in this browser are discarded, and the two seeded layouts return. Pasted printouts stay in the queue.</p>}
        {(pending?.kind === "revoke" || pending?.kind === "approve") && (
          <label className="field"><span>Your name</span><input type="text" value={who} onChange={(e) => setWho(e.target.value)} maxLength={80} autoComplete="name" /></label>
        )}
      </Dialog>
    </div>
  );
}
