import { useMemo, useRef, useState } from "react";
import type { ValidationCase, ValidationResult } from "@spoolgeist/core";
import { groupCases, plainCaseLabel } from "../gate-groups.js";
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

/** Checks on the rule's own patterns: they reuse the clean sample, so expected and observed states say nothing about why they failed. */
export function isStructural(c: ValidationCase): boolean {
  return c.caseId === "LS-template" || c.caseId === "LS-unexercised";
}

/**
 * The case the detail opens on: the first failing attack that changes a line, so a reader sees what got through;
 * when everything passes, text appended to a result line, the same attack as the overview's hero.
 */
export function firstToShow(ordered: readonly ValidationCase[], sample: readonly string[]): string {
  const attack = (c: ValidationCase) => !isStructural(c) && changedLine(sample, c) !== null;
  const pick = ordered.find((c) => !c.passed && attack(c))
    ?? ordered.find((c) => !c.passed)
    ?? ordered.find((c) => /^LS-.+-appended$/.test(c.caseId) && !/^LS-line\d+-appended$/.test(c.caseId))
    ?? ordered.find(attack)
    ?? ordered[0];
  return pick?.caseId ?? "";
}

/**
 * Every gate case as one cell, grouped by kind of attack. `shown` stages the
 * display of results that already exist (see useReplay); cells beyond it are
 * drawn as "not yet shown", never as a fake intermediate state.
 */
export function MutationMatrix({ result, sample, shown }: { result: ValidationResult; sample: readonly string[]; shown: number }) {
  const groups = useMemo(() => groupCases(result), [result]);
  const ordered = groups.flatMap((g) => g.cases);
  const [active, setActive] = useState<string>(() => firstToShow(ordered, sample));
  // Hover previews a case without replacing the one the reader chose; leaving the grid restores the choice.
  const [preview, setPreview] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeCase = ordered.find((c) => c.caseId === (preview ?? active));
  const done = shown >= ordered.length;
  const diff = activeCase ? changedLine(sample, activeCase) : null;
  let index = 0;

  const move = (delta: number) => {
    const i = ordered.findIndex((c) => c.caseId === active);
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, i + delta))];
    if (next) { setActive(next.caseId); refs.current[next.caseId]?.focus(); }
  };

  return (
    <div className="matrix">
      <div className="matrix-groups" onMouseLeave={() => setPreview(null)} role="grid" aria-label="Gate cases, grouped by kind of attack. Use arrow keys to move between cases.">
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
                    aria-label={`${plainCaseLabel(c)}: ${visible ? (c.passed ? "handled as required" : "NOT handled as required") : "not shown yet"}`}
                    onClick={() => { setActive(c.caseId); setPreview(null); }} onMouseEnter={() => setPreview(c.caseId)}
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
      {activeCase && !done && (
        <div className="matrix-detail is-pending"><p className="md-line muted">Each case&apos;s result appears here once every case has been shown.</p></div>
      )}
      {activeCase && done && (
        <div className={`matrix-detail${activeCase.passed ? "" : " is-fail"}`} aria-live={preview ? "off" : "polite"}>
          <p className="md-label">{plainCaseLabel(activeCase)}</p>
          {isStructural(activeCase) ? (
            <>
              <p className="md-line muted">Checked on the rule itself, before any printout is read.</p>
              {!activeCase.passed && activeCase.failureDetail && <p className="md-line"><span className="md-ln">engine detail</span><code>{activeCase.failureDetail}</code></p>}
              <p className="md-out">{activeCase.passed ? "Passed." : "Failed, so the gate rejects this rule."}</p>
            </>
          ) : (
            <>
              {diff ? (
                <p className="md-line"><span className="md-ln">line {diff.line + 1} {diff.kind}</span><code>{diff.text || "(blank)"}</code></p>
              ) : (
                <p className="md-line muted">{activeCase.caseId.startsWith("BL-0") && activeCase.caseId !== "BL-02" && activeCase.caseId !== "BL-03" ? "A whole printout or an engine property, not a single-line change." : "The clean sample, unchanged."}</p>
              )}
              <p className="md-out">Required <strong>{RESULT[activeCase.expectedState].word.toLowerCase()}</strong>, got <strong>{RESULT[activeCase.observedState].word.toLowerCase()}</strong>{activeCase.passed ? "." : ". The gate rejects this rule."}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
