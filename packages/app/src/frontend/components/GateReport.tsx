import type { ValidationResult } from "@spoolgeist/core";
import { groupCases } from "../gate-groups.js";
import { IconCheck, IconCross } from "./icons.js";
import { RESULT, fmtDate, shortHash } from "./status.js";
import { MutationMatrix } from "./MutationMatrix.js";
import { plainCaseLabel } from "../gate-groups.js";
import { useReplay } from "../replay.js";

/** Gate evidence grouped by kind of attack; failing groups open by default. */
export function GateReport({ result, compact, sample, headingLevel = 3 }: { result: ValidationResult; compact?: boolean; sample?: readonly string[] | undefined; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  const passed = result.cases.filter((c) => c.passed).length;
  const groups = groupCases(result);
  const { shown, replaying } = useReplay(result.cases.length, "gate-" + result.runId, { msPerStep: 28 });
  return (
    <div>
      <div className="panel-pad stack-sm">
        <p className="row" style={{ justifyContent: "space-between" }}>
          <strong style={{ color: "var(--ink)" }}>{passed} of {result.cases.length} cases behaved as required</strong>
          {!compact && <span className="hash">run {result.runId}, {fmtDate(result.ranAt)}, rule sha256 {shortHash(result.ruleContentHash)}</span>}
        </p>
        <div className="meter" role="img" aria-label={`${passed} of ${result.cases.length} passed`}><span style={{ width: `${(100 * passed) / result.cases.length}%` }} /></div>
        {sample && (
          <div style={{ marginTop: 16 }}>
            <MutationMatrix result={result} sample={sample} shown={shown} />
            <p className="small muted" style={{ marginTop: 8 }}>{replaying ? "Showing each case in the order it ran…" : "Select a cell to see the exact change the gate made."}</p>
          </div>
        )}
      </div>
      {sample && <H className="panel-pad" style={{ fontSize: "var(--t-sm)", paddingBottom: 0 }}>Cases by kind of attack</H>}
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
                            <span style={{ color: c.passed ? undefined : "var(--bad)", fontWeight: c.passed ? 400 : 600 }}>{c.passed ? "" : "Failed: "}{plainCaseLabel(c)}</span>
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
        <H style={{ fontSize: "var(--t-sm)", marginBottom: 4 }}>What this gate does not prove</H>
        <p className="small">{result.limitations}</p>
      </div>
    </div>
  );
}
