/**
 * verification.ts — turns a ProcessingResult into the explanation the UI
 * shows: the chain of checks the engine actually ran, a one-sentence verdict,
 * and grouped findings. Pure and derived ONLY from result fields; it never
 * re-runs or second-guesses the engine. (Claude Code, redesign 1 Dec 2026.)
 */
import type { OffendingLine, ProcessingResult, RuleRecord } from "@spoolgeist/core";

export type CheckState = "pass" | "fail" | "warn" | "skip";

export interface Check {
  id: "size" | "layout" | "integrity" | "lines" | "values" | "complete" | "plausible";
  label: string;
  state: CheckState;
  detail: string;
}

export interface Finding {
  /** 0-based line, or null for an absent line. */
  line: number | null;
  title: string;
  detail: string;
  reason: OffendingLine["reason"] | "suspicious";
}

/** The quoted measurement name in an engine detail string, if any. */
export function quotedName(detail: string): string | null {
  return /"([^"]+)"/.exec(detail)?.[1] ?? null;
}

function plural(n: number, one: string, many = one + "s") {
  return `${n} ${n === 1 ? one : many}`;
}

const LINE_REASONS = new Set(["unexplained", "tampered-value", "unit-mismatch"]);

/** Line-level problems first (they are on the paper), then absent results, then review items. */
export function findings(r: ProcessingResult): { primary: Finding[]; alsoUnverified: string[]; review: Finding[] } {
  const off = r.offendingLines ?? [];
  const primary: Finding[] = [];
  for (const o of off) {
    if (!LINE_REASONS.has(o.reason)) continue;
    const name = quotedName(o.detail);
    const title =
      o.reason === "unexplained"
        ? `Line ${o.lineNumber + 1} is not explained by the rule`
        : o.reason === "tampered-value"
          ? `${name ?? "A value"} on line ${o.lineNumber + 1} is not a valid number`
          : `${name ?? "A result"} on line ${o.lineNumber + 1} uses a different unit`;
    primary.push({ line: o.lineNumber, title, detail: o.detail, reason: o.reason });
  }
  const missing = off.filter((o) => o.reason === "missing-measurement").map((o) => quotedName(o.detail) ?? "a required result");
  let alsoUnverified: string[] = [];
  if (primary.length === 0) {
    // Pure truncation: the absent results ARE the finding.
    for (const m of missing) primary.push({ line: null, title: `${m} is missing from the printout`, detail: `No fully explained line for ${m} was found. A report without it cannot be accepted.`, reason: "missing-measurement" });
  } else {
    alsoUnverified = missing;
  }
  // A header/footer line the rule requires is absent: the printout is incomplete (cut off at its end or start).
  // One finding per end of the printout, however many of its required lines are absent.
  const structural = off.filter((o) => o.reason === "missing-structural-line");
  for (const [kind, title] of [["footer", "The end of the printout is missing"], ["header", "The start of the printout is missing"]] as const) {
    const these = structural.filter((o) => o.detail.startsWith(`A ${kind} line`));
    if (these.length) primary.push({ line: null, title, detail: these.map((o) => o.detail).join(" "), reason: "missing-structural-line" });
  }
  // (D60) A line the AI proposed as optional but no reviewer confirmed: required, and named as such, not as a cut-off end.
  const otherStructural = structural.filter((o) => !o.detail.startsWith("A header line") && !o.detail.startsWith("A footer line"));
  if (otherStructural.length) primary.push({ line: null, title: "A required line is missing", detail: otherStructural.map((o) => o.detail).join(" "), reason: "missing-structural-line" });
  for (const o of off) {
    if (o.reason === "input-too-large" || o.reason === "timeout") {
      primary.push({ line: null, title: o.reason === "timeout" ? "Processing time budget exceeded" : "Printout exceeds processing limits", detail: o.detail, reason: o.reason });
    }
  }
  const review: Finding[] = (r.suspiciousContent ?? []).map((s) => ({
    line: s.lineNumber,
    title:
      s.suspicionKind === "duplicate-measurement"
        ? `${quotedName(s.detail) ?? "A result"} is printed more than once`
        : s.suspicionKind === "out-of-range"
          ? `Line ${s.lineNumber + 1}: value outside the plausible range`
          : s.suspicionKind === "template-variation"
            ? `Line ${s.lineNumber + 1} repeats a fixed line with different text`
            : `Line ${s.lineNumber + 1}: values are inconsistent`,
    detail: s.detail,
    reason: "suspicious",
  }));
  return { primary, alsoUnverified, review };
}

export function verdictSentence(r: ProcessingResult, rule?: RuleRecord): string {
  const s = r.lineAccountingSummary;
  switch (r.state) {
    case "accepted":
      return `All ${s.totalLines} lines are explained and ${plural(r.extractedValues.length, "result")} ${r.extractedValues.length === 1 ? "is" : "are"} released.`;
    case "layout-mismatch":
      return "No approved layout recognises this printout, so nothing was read from it.";
    case "review":
      return `Every line is explained, but ${plural(findings(r).review.length, "item")} need${findings(r).review.length === 1 ? "s" : ""} a person's decision before release.`;
    case "refusal": {
      const f = findings(r).primary;
      const first = f[0];
      const layout = rule ? `the approved ${rule.rule.layoutName.replace(/\s*\(.*\)$/, "")} rule` : "the approved rule";
      if (!first) return "The printout was refused.";
      let head: string;
      if (first.reason === "unexplained") head = `Line ${first.line! + 1} contains text ${layout} does not explain.`;
      else head = first.title + ".";
      return f.length > 1 ? `${head} ${plural(f.length - 1, "other problem")} found.` : head;
    }
  }
}

export function checks(r: ProcessingResult, rule?: RuleRecord): Check[] {
  const s = r.lineAccountingSummary;
  const off = r.offendingLines ?? [];
  const has = (reason: OffendingLine["reason"]) => off.some((o) => o.reason === reason);
  const out: Check[] = [];
  const tooBig = has("input-too-large") || has("timeout");
  out.push({
    id: "size",
    label: "Within processing limits",
    state: tooBig ? "fail" : "pass",
    detail: tooBig ? (off.find((o) => o.reason === "input-too-large" || o.reason === "timeout")?.detail ?? "") : plural(s.totalLines, "line"),
  });
  const skipRest = (from: Check["id"][], why: string) => {
    const labels: Record<Check["id"], string> = {
      size: "", layout: "Layout recognised", integrity: "Rule approved and unchanged", lines: "Every line explained",
      values: "Values and units as approved", complete: "All required results present", plausible: "Values plausible and unambiguous",
    };
    for (const id of from) out.push({ id, label: labels[id], state: "skip", detail: why });
  };
  if (tooBig) {
    skipRest(["layout", "integrity", "lines", "values", "complete", "plausible"], "Not checked: the printout was rejected before matching.");
    return out;
  }
  if (r.state === "layout-mismatch") {
    out.push({ id: "layout", label: "Layout recognised", state: "fail", detail: "No active rule matches this printout." });
    skipRest(["integrity", "lines", "values", "complete", "plausible"], "Not checked: there is no rule to check against.");
    return out;
  }
  out.push({ id: "layout", label: "Layout recognised", state: "pass", detail: rule ? `${rule.rule.layoutName}, rule version ${rule.rule.layoutVersion}` : (r.ruleId ?? "") });
  out.push({
    id: "integrity",
    label: "Rule approved and unchanged",
    state: "pass",
    detail: rule?.approvalRecord ? `Content hash matches the approval by ${rule.approvalRecord.approvedBy.replace(/\s*\(.*\)$/, "")}.` : "Content hash matches its approval.",
  });
  const unexplained = off.filter((o) => o.reason === "unexplained");
  out.push({
    id: "lines",
    label: "Every line explained",
    state: unexplained.length ? "fail" : "pass",
    detail: unexplained.length
      ? `${plural(unexplained.length, "line")} not explained (${unexplained.map((o) => "line " + (o.lineNumber + 1)).join(", ")}).`
      : `${s.totalLines} of ${s.totalLines} lines.`,
  });
  const bad = off.filter((o) => o.reason === "tampered-value" || o.reason === "unit-mismatch");
  out.push({
    id: "values",
    label: "Values and units as approved",
    state: bad.length ? "fail" : "pass",
    detail: bad.length
      ? bad.map((o) => `line ${o.lineNumber + 1}: ${o.reason === "unit-mismatch" ? "unit changed" : "not a valid number"}`).join("; ") + "."
      : unexplained.length
        ? "Values on the explained lines are plain numbers in the approved unit."
        : "Every value is a plain number in the approved unit.",
  });
  const missing = off.filter((o) => o.reason === "missing-measurement");
  const structural = off.filter((o) => o.reason === "missing-structural-line");
  const parts: string[] = [];
  if (missing.length) parts.push(`Not found on an explained line: ${missing.map((o) => quotedName(o.detail) ?? "?").join(", ")}.`);
  const cutOff = structural.filter((o) => o.detail.startsWith("A header line") || o.detail.startsWith("A footer line")).length;
  if (cutOff) parts.push(`${plural(cutOff, "required header or footer line")} missing: the printout looks cut off.`);
  if (structural.length > cutOff) parts.push(`${plural(structural.length - cutOff, "other required line")} missing.`);
  for (const n of r.notes ?? []) parts.push(`Note: ${n.detail}`);
  out.push({
    id: "complete",
    label: "All required results present",
    state: missing.length || structural.length ? "fail" : "pass",
    detail: parts.length ? parts.join(" ") : `${plural(r.extractedValues.length, "result")} found.`,
  });
  if (r.state === "refusal") {
    out.push({ id: "plausible", label: "Values plausible and unambiguous", state: "skip", detail: "Not checked: the printout was already refused." });
  } else {
    const n = (r.suspiciousContent ?? []).length;
    out.push({ id: "plausible", label: "Values plausible and unambiguous", state: n ? "warn" : "pass", detail: n ? `${plural(n, "item")} for a person to decide.` : "Within the plausible ranges in the rule." });
  }
  return out;
}

/** Short margin note for a printout line. */
export function marginNote(r: ProcessingResult | undefined, line: number): { kind: "value" | "problem" | "review"; text: string } | null {
  if (!r) return null;
  const v = r.extractedValues.find((x) => x.provenance.lineNumber === line);
  const o = (r.offendingLines ?? []).find((x) => x.lineNumber === line);
  const s = (r.suspiciousContent ?? []).find((x) => x.lineNumber === line);
  if (o) {
    const name = quotedName(o.detail);
    return {
      kind: "problem",
      text: o.reason === "unexplained" ? "Not explained by the rule" : o.reason === "tampered-value" ? `${name ?? "Value"}: not a valid number` : o.reason === "unit-mismatch" ? `${name ?? "Result"}: unit changed` : "Not explained",
    };
  }
  if (v) return { kind: s ? "review" : "value", text: `${v.measurementName} ${v.rawValue}${v.unit ? " " + v.unit : ""}` };
  if (s) return { kind: "review", text: "Needs a decision" };
  return null;
}
