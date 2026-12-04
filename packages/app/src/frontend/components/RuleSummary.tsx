import type { ExtractionRule } from "@spoolgeist/core";

/** A rule in plain language first; its patterns on request. */
export function RuleSummary({ rule }: { rule: ExtractionRule }) {
  const extracts = rule.lineClassifications.filter((c) => c.kind === "extract");
  const fixed = rule.lineClassifications.filter((c) => c.kind !== "extract");
  const count = (k: string) => fixed.filter((c) => c.kind === k).length;
  const ignored = fixed.filter((c) => c.kind === "ignore");
  return (
    <div className="stack">
      <p>
        Recognises the layout by the text <code className="mono">{rule.layoutMatchExpression}</code>.
      </p>
      <div>
        <p style={{ marginBottom: 8 }}>Reads {extracts.length} results, each from one complete line:</p>
        <div className="panel table-scroll">
          <table className="rule-table">
            <thead><tr><th scope="col">Result</th><th scope="col">Unit must be</th><th scope="col">Plausible range</th><th scope="col">If missing</th></tr></thead>
            <tbody>
              {extracts.map((c) => c.kind === "extract" && (
                <tr key={c.measurementId}>
                  <td data-label="Result">{c.measurementName}</td>
                  <td data-label="Unit must be" className="val" style={{ fontWeight: 400 }}>{c.expectedUnit ?? "not checked"}</td>
                  <td data-label="Plausible range" className="val" style={{ fontWeight: 400 }}>{c.plausibleRange ? `${c.plausibleRange.min} to ${c.plausibleRange.max}` : "not checked"}</td>
                  <td data-label="If missing">{c.required === false ? "allowed" : "refuse"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p>
        Accepts {fixed.length} other kinds of line as fixed text
        {count("header") ? `: ${count("header")} header${count("header") > 1 ? "s" : ""}` : ""}
        {count("footer") ? `, ${count("footer")} footer${count("footer") > 1 ? "s" : ""}` : ""}
        {ignored.length ? `, and ${ignored.map((c) => (c.kind === "ignore" ? c.reason.toLowerCase() : "")).join("; ")}` : ""}.
        Any other line refuses the printout.
      </p>
      <details className="disclose">
        <summary>Show the {rule.lineClassifications.length} line patterns</summary>
        <p className="small muted" style={{ marginTop: 8 }}>Each pattern must match a whole line. Patterns run on RE2, a regular-expression engine that never backtracks, so matching time grows only with the length of the line.</p>
        <div className="panel table-scroll" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th scope="col">Line kind</th><th scope="col">Pattern</th></tr></thead>
            <tbody>
              {rule.lineClassifications.map((c, i) => (
                <tr key={i}>
                  <td>{c.kind === "extract" ? c.measurementName : c.kind === "ignore" ? `Ignored: ${c.reason}` : c.kind === "header" ? "Header" : "Footer"}</td>
                  <td><code className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{c.lineMatchExpression === "" ? "(empty line)" : c.lineMatchExpression}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
