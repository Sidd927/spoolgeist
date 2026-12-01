import type { ValidationResult } from "@spoolgeist/core";
import { groupCases } from "../gate-groups.js";
import { IconCheck, IconCross } from "./icons.js";
import { RESULT, fmtDate, shortHash } from "./status.js";

/** Gate evidence grouped by kind of attack; failing groups open by default. */
export function GateReport({ result, compact }: { result: ValidationResult; compact?: boolean }) {
  const passed = result.cases.filter((c) => c.passed).length;
  const groups = groupCases(result);
  return (
    <div>
      <div className="panel-pad stack-sm">
        <p className="row" style={{ justifyContent: "space-between" }}>
          <strong style={{ color: "var(--ink)" }}>{passed} of {result.cases.length} cases behaved as required</strong>
          {!compact && <span className="hash">run {result.runId}, {fmtDate(result.ranAt)}, rule sha256 {shortHash(result.ruleContentHash)}</span>}
        </p>
        <div className="meter" role="img" aria-label={`${passed} of ${result.cases.length} passed`}><span style={{ width: `${(100 * passed) / result.cases.length}%` }} /></div>
      </div>
      <ul className="attack-groups">
        {groups.map((g) => {
          const ok = g.passed === g.cases.length;
          return (
            <li key={g.id}>
              <details open={!ok}>
                <summary>
                  <span className={ok ? "is-ok-fg" : "is-bad-fg"}>{ok ? <IconCheck title="all passed" /> : <IconCross title="some failed" />}</span>
                  <span className="an">{g.title}<span className="ad">{g.expectation}</span></span>
                  <span className="count">{g.passed}/{g.cases.length}</span>
                </summary>
                <div className="cases table-scroll">
                  <table>
                    <thead><tr><th scope="col">What the gate tried</th><th scope="col">Required</th><th scope="col">Got</th></tr></thead>
                    <tbody>
                      {g.cases.map((c) => (
                        <tr key={c.caseId}>
                          <td>
                            <span style={{ color: c.passed ? undefined : "var(--bad)", fontWeight: c.passed ? 400 : 600 }}>{c.passed ? "" : "Failed: "}{c.caseLabel}</span>
                            {c.failureDetail && <div className="muted">{c.failureDetail}</div>}
                            <details className="disclose"><summary>Printout used ({c.caseId})</summary><pre className="code">{c.reportContent}</pre></details>
                          </td>
                          <td>{RESULT[c.expectedState].word}</td>
                          <td style={{ color: c.passed ? undefined : "var(--bad)" }}>{RESULT[c.observedState].word}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      <div className="panel-pad" style={{ borderTop: "1px solid var(--line)" }}>
        <h3 style={{ fontSize: "var(--t-sm)", marginBottom: 4 }}>What this gate does not prove</h3>
        <p className="small">{result.limitations}</p>
      </div>
    </div>
  );
}
