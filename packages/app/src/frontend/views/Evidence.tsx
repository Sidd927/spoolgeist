import { useApp } from "../context.js";
import { href } from "../router.js";
import { GateReport } from "../components/GateReport.js";
import { IconBack } from "../components/icons.js";
import { shortLayoutName } from "../rule-edits.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";

export function Evidence({ runId }: { runId: string }) {
  const app = useApp();
  const v = app.state.validations[runId];
  const rec = app.state.records.find((r) => r.contentHash === v?.ruleContentHash);
  return (
    <div className="page-narrow">
      <a className="btn btn-quiet btn-sm" style={{ marginLeft: -12 }} href={href(rec ? "layouts/" + rec.rule.layoutId : "layouts")}><IconBack />{rec ? shortLayoutName(rec.rule.layoutName) : "Layouts"}</a>
      {!v ? (
        <div className="stack" style={{ marginTop: 16 }}><h1>Gate run not found</h1><p>This run is not stored in this browser. It may have been cleared by resetting the demo.</p></div>
      ) : (
        <>
          <div className="page-head" style={{ marginTop: 8 }}>
            <div>
              <h1>Gate evidence{rec ? `: ${shortLayoutName(rec.rule.layoutName)}` : ""}</h1>
              <p className="muted measure">Everything the validation gate tried against this exact rule content, and what happened.</p>
            </div>
          </div>
          <div className="panel"><GateReport result={v} headingLevel={2} sample={rec ? LAYOUT_SAMPLES[rec.rule.layoutId as keyof typeof LAYOUT_SAMPLES]?.lines : undefined} /></div>
        </>
      )}
    </div>
  );
}
