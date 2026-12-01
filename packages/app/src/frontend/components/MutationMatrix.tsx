import { useMemo, useRef, useState } from "react";
import type { ValidationCase, ValidationResult } from "@spoolgeist/core";
import { groupCases } from "../gate-groups.js";
import { RESULT } from "./status.js";

/** The first line where a gate case's printout differs from the sample, so a reader sees the actual attack. */
export function changedLine(sample: readonly string[], c: ValidationCase): { line: number; text: string; kind: "changed" | "added" | "removed" } | null {
  const lines = c.reportContent.split("\n");
  const n = Math.max(lines.length, sample.length);
  for (let i = 0; i < n; i++) {
    if (lines[i] !== sample[i]) {
      if (lines.length > sample.length && lines[i + 1] === sample[i]) return { line: i, text: lines[i] ?? "", kind: "added" };
      if (lines.length < sample.length) return { line: i, text: sample[i] ?? "", kind: "removed" };
      return { line: i, text: lines[i] ?? "", kind: "changed" };
    }
  }
  return null;
}

/**
 * Every gate case as one cell, grouped by kind of attack. `shown` stages the
 * display of results that already exist (see useReplay); cells beyond it are
 * drawn as "not yet shown", never as a fake intermediate state.
 */
export function MutationMatrix({ result, sample, shown }: { result: ValidationResult; sample: readonly string[]; shown: number }) {
  const groups = useMemo(() => groupCases(result), [result]);
  const ordered = groups.flatMap((g) => g.cases);
  const [active, setActive] = useState<string>(() => ordered.find((c) => !c.passed)?.caseId ?? ordered[0]?.caseId ?? "");
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeCase = ordered.find((c) => c.caseId === active);
  const diff = activeCase ? changedLine(sample, activeCase) : null;
  let index = 0;

  const move = (delta: number) => {
    const i = ordered.findIndex((c) => c.caseId === active);
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, i + delta))];
    if (next) { setActive(next.caseId); refs.current[next.caseId]?.focus(); }
  };

  return (
    <div className="matrix">
      <div className="matrix-groups" role="grid" aria-label="Gate cases, grouped by kind of attack. Use arrow keys to move between cases.">
        {groups.map((g) => (
          <div key={g.id} className="mg" role="row">
            <span className="mg-title" role="rowheader">{g.title}</span>
            <span className="mg-cells">
              {g.cases.map((c) => {
                const i = index++;
                const visible = i < shown;
                const state = !visible ? "pending" : c.passed ? "pass" : "fail";
                return (
                  <button key={c.caseId} ref={(el) => { refs.current[c.caseId] = el; }} role="gridcell"
                    className={`cell is-${state}${active === c.caseId ? " is-active" : ""}`}
                    tabIndex={active === c.caseId ? 0 : -1}
                    aria-label={`${c.caseLabel}: ${visible ? (c.passed ? "handled as required" : "NOT handled as required") : "not shown yet"}`}
                    onClick={() => setActive(c.caseId)} onMouseEnter={() => setActive(c.caseId)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); move(1); }
                      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); move(-1); }
                    }}>
                    <span aria-hidden="true">{state === "pass" ? "✓" : state === "fail" ? "✕" : ""}</span>
                  </button>
                );
              })}
            </span>
          </div>
        ))}
      </div>
      {activeCase && (
        <div className={`matrix-detail${activeCase.passed ? "" : " is-fail"}`} aria-live="polite">
          <p className="md-label">{activeCase.caseLabel}</p>
          {diff ? (
            <p className="md-line"><span className="md-ln">line {diff.line + 1} {diff.kind}</span><code>{diff.text || "(blank)"}</code></p>
          ) : (
            <p className="md-line muted">{activeCase.caseId.startsWith("BL-0") && activeCase.caseId !== "BL-02" && activeCase.caseId !== "BL-03" ? "A whole printout or an engine property, not a single-line change." : "The clean sample, unchanged."}</p>
          )}
          <p className="md-out">Required <strong>{RESULT[activeCase.expectedState].word.toLowerCase()}</strong>, got <strong>{RESULT[activeCase.observedState].word.toLowerCase()}</strong>{activeCase.passed ? "." : ". The gate rejects this rule."}</p>
        </div>
      )}
    </div>
  );
}
