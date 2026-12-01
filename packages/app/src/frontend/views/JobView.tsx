import { useEffect, useState } from "react";
import { useApp } from "../context.js";
import { href, go } from "../router.js";
import { checks, findings, verdictSentence } from "../verification.js";
import { RESULT, fmtDate, shortHash } from "../components/status.js";
import { Printout, Legend } from "../components/Printout.js";
import { Chain } from "../components/Chain.js";
import { IconBack, IconEdit, Ghost } from "../components/icons.js";
import { shortLayoutName } from "../rule-edits.js";
import type { Processed } from "./Desk.js";
import { useReplay } from "../replay.js";

const SOURCE: Record<string, string> = { sample: "Synthetic sample", pasted: "Pasted in this browser", edited: "Edited copy" };

export function JobView({ p, onEdit }: { p: Processed; onEdit: () => void }) {
  const { state, jobs } = useApp();
  const { job, result: r, ms } = p;
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [job.id]);

  const rule = state.records.find((x) => x.contentHash === r.ruleContentHash);
  const tone = RESULT[r.state].tone;
  const f = findings(r);
  const gate = rule?.validationRunId ? state.validations[rule.validationRunId] : undefined;
  const parent = job.parentId ? jobs.find((j) => j.id === job.parentId) : undefined;
  const chainChecks = checks(r, rule);
  // Stage the display of decisions the engine has already made: lines first, then the checks.
  const steps = job.lines.length + chainChecks.length;
  const { shown, replaying, replay, skip } = useReplay(steps, `job-${job.id}-${r.ruleContentHash ?? "none"}-${r.state}`, { msPerStep: 55 });
  const linesShown = Math.min(shown, job.lines.length);
  const checksShown = Math.max(0, shown - job.lines.length);

  const showLine = (line: number | null) => {
    if (line === null) return;
    setSelected(line);
    document.getElementById(`line-${line + 1}`)?.scrollIntoView({ block: "center" });
  };

  return (
    <article aria-labelledby="job-title">
      <a className="btn btn-quiet btn-sm backlink" href={href("queue")}><IconBack />Print queue</a>
      <div className="job-top">
        <div className="job-title">
          <h1 id="job-title">{job.title}</h1>
          <span className="source">{SOURCE[job.source]}</span>
        </div>
        <button className="btn btn-sm" onClick={onEdit}><IconEdit />Edit a copy</button>
      </div>
      {job.note && <p className="muted small" style={{ margin: "-8px 0 16px" }}>{job.note}</p>}
      {job.ingestNote && <p className="muted small" style={{ margin: "-8px 0 16px" }}>Normalised on capture: {job.ingestNote} Nothing inside a line was changed.</p>}
      {parent && <p className="muted small" style={{ margin: "-8px 0 16px" }}>Edited from <a href={href("jobs/" + parent.id)}>{parent.title}</a>. The original is unchanged.</p>}

      <section className={`verdict is-${tone}`} aria-labelledby="verdict-h">
        <span className={`tag is-${tone} is-lg`}>{(() => { const I = RESULT[r.state].Icon; return <I />; })()}<span id="verdict-h">{RESULT[r.state].word}</span></span>
        <p className="verdict-text">{verdictSentence(r, rule)}</p>
        {r.state === "refusal" && <p className="verdict-sub">Nothing from this printout is released. The problems are marked on the printout below.</p>}
        {r.state === "review" && <p className="verdict-sub">The values are shown for a decision, not released as verified results.</p>}
        {r.state === "layout-mismatch" && (
          <div className="verdict-actions row">
            <button className="btn btn-primary" onClick={() => go(`layouts/new?job=${encodeURIComponent(job.id)}`)}>Teach Spoolgeist this layout</button>
            <span className="small muted">An AI drafts a rule once; you check and approve it.</span>
          </div>
        )}
      </section>

      <div className="job-grid">
        <section aria-label="Printout">
          <div className="paper-tools">
            <Legend />
            <div className="row replay-ctl">
              <span className="small muted" aria-live="polite">{replaying ? `Checked in ${ms < 1 ? "under 1 ms" : ms.toFixed(1) + " ms"}. Replaying the order of decisions…` : `Checked in ${ms < 1 ? "under 1 ms" : ms.toFixed(1) + " ms"} in this browser.`}</span>
              {replaying ? <button className="btn btn-quiet btn-sm" onClick={skip}>Skip</button> : <button className="btn btn-quiet btn-sm" onClick={replay}>Replay the check</button>}
            </div>
          </div>
          <Printout lines={job.lines} result={r} selected={replaying ? null : selected} onSelect={setSelected} label={`Printout: ${job.title}`} reveal={r.state === "layout-mismatch" ? Infinity : linesShown} />
        </section>

        <div className="job-side">
          {f.primary.length > 0 && (
            <section className="panel findings" aria-labelledby="why-h">
              <div className="panel-head"><h2 id="why-h" className="row" style={{ gap: 8 }}><Ghost />Why it was refused</h2></div>
              <ol>
                {f.primary.map((x, i) => (
                  <li key={i}>
                    {x.line !== null
                      ? <button className="finding-btn" onClick={() => showLine(x.line)}>{x.title}</button>
                      : <span className="finding-btn" style={{ cursor: "default" }}>{x.title}</span>}
                    <p className="detail">{x.line !== null && <code className="mono">{JSON.stringify(job.lines[x.line])}</code>}</p>
                  </li>
                ))}
              </ol>
              {(f.alsoUnverified.length > 0 || r.extractedValues.length > 0) && (
                <div className="after">
                  {f.alsoUnverified.length > 0 && <p>Also not verified as a result: {f.alsoUnverified.join(", ")}.</p>}
                  {r.extractedValues.length > 0 && (
                    <p style={{ marginTop: f.alsoUnverified.length ? 6 : 0 }}>
                      {r.extractedValues.length} {r.extractedValues.length === 1 ? "result was" : "results were"} read from explained lines ({r.extractedValues.map((v) => v.measurementName).join(", ")}) but {r.extractedValues.length === 1 ? "is" : "are"} withheld, because the printout as a whole is refused.
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {f.review.length > 0 && (
            <section className="panel findings is-warn" aria-labelledby="review-h">
              <div className="panel-head"><h2 id="review-h">For a person to decide</h2></div>
              <ol>
                {f.review.map((x, i) => (
                  <li key={i}>
                    <button className="finding-btn" onClick={() => showLine(x.line)}>{x.title}</button>
                    <p className="detail">{x.detail}</p>
                  </li>
                ))}
              </ol>
              <p className="after">Recording a person&apos;s decision is not part of this prototype. Nothing here is released until it is.</p>
            </section>
          )}

          {(r.state === "accepted" || r.state === "review") && (
            <section className="panel" aria-labelledby="vals-h">
              <div className="panel-head">
                <h2 id="vals-h">{r.state === "accepted" ? "Results released" : "Results awaiting a decision"}</h2>
                <span className="small muted">Select one to see its source</span>
              </div>
              <div className="table-scroll">
                <table aria-labelledby="vals-h">
                  <thead><tr><th scope="col">Result</th><th scope="col" className="num">Value</th><th scope="col">Unit</th><th scope="col" className="num">Line</th></tr></thead>
                  <tbody>
                    {r.extractedValues.map((v) => {
                      const on = selected === v.provenance.lineNumber;
                      return (
                        <tr key={v.measurementId + v.provenance.lineNumber} className="pick" aria-selected={on} tabIndex={0}
                          onClick={() => showLine(v.provenance.lineNumber)}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showLine(v.provenance.lineNumber); } }}>
                          <td>{v.measurementName}{v.plausibilityStatus === "out-of-range" && <span className="tag is-warn" style={{ marginLeft: 8 }}>implausible</span>}</td>
                          <td className="num">{v.rawValue}</td>
                          <td className="val" style={{ fontWeight: 400 }}>{v.unit ?? ""}</td>
                          <td className="num">{v.provenance.lineNumber + 1}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="panel" aria-labelledby="checks-h">
            <div className="panel-head"><h2 id="checks-h">What was checked</h2><span className="small muted">in order</span></div>
            <Chain checks={chainChecks} shown={checksShown} />
          </section>

          <section className="panel" aria-labelledby="basis-h">
            <div className="panel-head"><h2 id="basis-h">Basis for this result</h2></div>
            <dl className="facts">
              {rule ? (
                <>
                  <dt>Rule</dt><dd><a href={href("layouts/" + rule.rule.layoutId)}>{shortLayoutName(rule.rule.layoutName)}</a>, version {rule.rule.layoutVersion}</dd>
                  <dt>Drafted by</dt><dd>{rule.proposalSource?.kind === "recorded-ai" ? `AI (${rule.proposalSource.model}, recorded response)` : rule.proposalSource?.kind ?? "unknown"}</dd>
                  <dt>Checked by gate</dt><dd>{gate ? <a href={href("evidence/" + gate.runId)}>{gate.cases.filter((c) => c.passed).length} of {gate.cases.length} cases passed</a> : "no record"}</dd>
                  {rule.approvalRecord && <><dt>Approved by</dt><dd>{rule.approvalRecord.approvedBy}, {fmtDate(rule.approvalRecord.approvedAt)}</dd></>}
                  <dt>Rule content</dt><dd><span className="hash" title={rule.contentHash}>sha256 {shortHash(rule.contentHash)}</span>, matches the approval</dd>
                </>
              ) : (
                <><dt>Rule</dt><dd>None. No active rule recognises this layout.</dd></>
              )}
              <dt>AI calls</dt><dd>{r.aiCallCount} while reading this printout</dd>
              <dt>Where</dt><dd>In this browser, {ms < 1 ? "under 1 ms" : `${ms.toFixed(1)} ms`}</dd>
            </dl>
          </section>
        </div>
      </div>
    </article>
  );
}
