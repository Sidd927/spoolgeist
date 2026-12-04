import { useMemo, useState } from "react";
import type { ProcessingResult } from "@spoolgeist/core";
import { useApp } from "../context.js";
import { makeReport, process } from "../state.js";
import { describeIngest, normalizePrintout } from "@spoolgeist/core";
import { newJob, sameLines, type Job } from "../jobs.js";
import { go, href } from "../router.js";
import { ResultIcon, RESULT } from "../components/status.js";
import { IconPlus } from "../components/icons.js";
import { Dialog } from "../components/Dialog.js";
import { JobView } from "./JobView.js";
import { Intro } from "./Intro.js";
import { shortLayoutName } from "../rule-edits.js";

declare const performance: { now(): number };

export interface Processed {
  job: Job;
  result: ProcessingResult;
  ms: number;
}

/** Runs every job through the deterministic engine with the current rules. Cheap (≈1 ms each). */
function useProcessed(): Processed[] {
  const { state, jobs } = useApp();
  return useMemo(
    () =>
      jobs.map((job) => {
        const t0 = performance.now();
        const result = process(state, makeReport(job.lines, job.id, job.createdAt, job.title));
        return { job, result, ms: performance.now() - t0 };
      }),
    [state, jobs],
  );
}

export function Desk({ jobId }: { jobId: string | null }) {
  const app = useApp();
  const processed = useProcessed();
  const current = processed.find((p) => p.job.id === jobId) ?? null;
  const [editor, setEditor] = useState<{ parent: Job | null; text: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const submitEdit = () => {
    if (!editor) return;
    const { lines, notes } = normalizePrintout(editor.text);
    if (!editor.text.trim()) return setEditError("Paste the text of a printout first.");
    if (editor.parent && sameLines(lines, editor.parent.lines)) return setEditError("The text is unchanged. Edit it, or cancel.");
    const j = newJob(lines, app.now(), app.jobs, editor.parent ?? undefined, describeIngest(notes));
    app.addJob(j);
    setEditor(null);
    setEditError(null);
    go("jobs/" + j.id);
  };

  const user = processed.filter((p) => p.job.source !== "sample");
  const samples = processed.filter((p) => p.job.source === "sample");

  return (
    <div className={`desk${current ? " has-job" : ""}`}>
      <nav className="queue" aria-label="Print queue">
        <div className="queue-head">
          <h2>Print queue</h2>
          <button className="btn btn-sm" onClick={() => { setEditError(null); setEditor({ parent: null, text: "" }); }}><IconPlus />Paste printout</button>
        </div>
        {user.length > 0 && (
          <>
            <h3 className="queue-group" id="q-user">Added in this browser</h3>
            <ul aria-labelledby="q-user">{user.map((p) => <QueueItem key={p.job.id} p={p} current={p.job.id === jobId} />)}</ul>
          </>
        )}
        <h3 className="queue-group" id="q-samples">Synthetic sample printouts</h3>
        <ul aria-labelledby="q-samples">{samples.map((p) => <QueueItem key={p.job.id} p={p} current={p.job.id === jobId} />)}</ul>
      </nav>

      <div className="job">
        {current ? (
          <JobView p={current} onEdit={() => { setEditError(null); setEditor({ parent: current.job, text: current.job.lines.join("\n") }); }} />
        ) : (
          <Intro processed={processed} />
        )}
      </div>

      <Dialog open={!!editor} onClose={() => setEditor(null)}
        title={editor?.parent ? `Edit a copy of “${editor.parent.title}”` : "Paste a printout"}
        actions={<>
          <button className="btn" onClick={() => setEditor(null)}>Cancel</button>
          <button className="btn btn-primary" onClick={submitEdit}>Add to queue and check</button>
        </>}>
        <p className="small">
          {editor?.parent
            ? "The original stays exactly as captured. Your edited text becomes a new job in the queue, checked against the active rules."
            : "Paste the plain text of a printout. It is checked in this browser against the active rules and added to the queue. Use synthetic text only."}
        </p>
        <label className="field">
          <span>Printout text</span>
          <textarea rows={16} value={editor?.text ?? ""} spellCheck={false} autoFocus
            onChange={(e) => editor && setEditor({ ...editor, text: e.target.value })}
            aria-describedby={editError ? "edit-error" : undefined} />
        </label>
        {editError && <p id="edit-error" className="callout is-bad" role="alert">{editError}</p>}
      </Dialog>
    </div>
  );
}

function QueueItem({ p, current }: { p: Processed; current: boolean }) {
  const { state } = useApp();
  const rule = state.records.find((r) => r.contentHash === p.result.ruleContentHash);
  const sub = rule ? `${RESULT[p.result.state].word}, ${shortLayoutName(rule.rule.layoutName)}` : RESULT[p.result.state].word;
  return (
    <li>
      <a className="qitem" href={href("jobs/" + p.job.id)} aria-current={current ? "page" : undefined}>
        <span className="qicon"><ResultIcon state={p.result.state} /></span>
        <span className="qtitle">{p.job.title}<span className="sr-only">,</span></span>
        <span className="qsub">{sub}</span>
      </a>
    </li>
  );
}
