/**
 * validation-gate.ts — runs a proposed rule against a fixed baseline suite and
 * mutations of the onboarded (synthetic) report. Written by Claude Code from
 * the design's "Validation Architecture" section.
 *
 * The gate never writes to a rule store and never activates anything. It uses
 * evaluateProposal(), which runs the same matching logic as production
 * processing but without lifecycle guards.
 *
 * What the gate shows: the rule refuses or escalates every mutation in this
 * suite, accepts the clean sample, and behaves deterministically.
 * What it does NOT show: see LIMITATIONS_DISCLAIMER (verbatim from the design).
 */
import { evaluateProposal } from "./engine.js";
import { compileExpression, runFullMatch } from "./expression-runner.js";
import { computeRuleHash, sha256Hex } from "./rule-hash.js";
import { parseLineTemplate, BLANK_FORMS, roleProblems, policyHash, listFieldSlots, declarationAllows, declarationShapeProblem, optionalCandidates, SEMANTICS_VERSIONS, type FieldDeclarations, type FieldPolicy } from "./line-template.js";
import type {
  ExtractionRule,
  LineClassification,
  ProcessingResult,
  ProcessingState,
  Report,
  ValidationCase,
  ValidationResult,
} from "./types.js";

export const LIMITATIONS_DISCLAIMER =
  "This gate checks the rule against a fixed suite of synthetic test cases. " +
  "It does not prove the rule is correct for all possible reports. " +
  "It does not test against real patient data. " +
  "It does not detect all possible rule authoring errors. " +
  "A passed gate is a necessary condition for activation, not a proof of safety.";

export interface GateInput {
  rule: ExtractionRule;
  /** The synthetic report being onboarded; must be accepted by a correct rule. */
  sampleLines: readonly string[];
  /** Samples of OTHER known layouts; each must be a layout-mismatch (BL-06). */
  otherLayoutSamples?: readonly { layoutId: string; lines: readonly string[] }[];
  /** Supplied by the caller so the gate itself stays deterministic. */
  ranAt: string;
  /** (D54, Claude Code, 4 Dec 2026) slots a human declared variable (the record's fieldDeclarations). Every other slot is fixed. */
  fieldDeclarations?: FieldDeclarations;
  /** (D60) Optional items the named reviewer confirmed; every other AI-proposed optional item is gated as REQUIRED. */
  optionalConfirmed?: readonly string[];
}

export const INJECTED_LINE = "HIV SCREEN           REACTIVE";
export const APPENDED_TEXT = "  HIV REACTIVE";

type Extract = Extract_<LineClassification>;
type Extract_<T> = T extends { kind: "extract" } ? T : never;

export function runValidationGate(input: GateInput): ValidationResult {
  const { rule, sampleLines } = input;
  const contentHash = computeRuleHash(rule);
  const cases: ValidationCase[] = [];
  const results: ProcessingResult[] = [];

  // The field policy comes from the clean sample (its witness values) plus declared overrides, and every case
  // below is evaluated under it: the gate tests exactly what will run after approval.
  const policy = buildFieldPolicy(rule, safeEvaluate(rule, sampleLines), input.fieldDeclarations ?? {}, input.optionalConfirmed ?? []);
  const pHash = policyHash(policy);
  const evaluate = (lines: readonly string[]): ProcessingResult => {
    const r = safeEvaluate(rule, lines, policy);
    results.push(r);
    return r;
  };

  const add = (
    caseId: string,
    caseLabel: string,
    property: string,
    kind: ValidationCase["kind"],
    lines: readonly string[],
    expectedState: ProcessingState,
    extra?: (r: ProcessingResult) => string | null,
    /** Other outcomes that are equally safe for this case (e.g. an unrecognised layout instead of a refusal). */
    equivalent: readonly ProcessingState[] = [],
  ): ProcessingResult => {
    const r = evaluate(lines);
    let failureDetail: string | null = null;
    if (r.state !== expectedState && !equivalent.includes(r.state)) {
      failureDetail = `expected ${expectedState}, observed ${r.state}` + (r.resolutionHint?.startsWith("Gate error") ? ` (${r.resolutionHint})` : "");
    } else if (extra) {
      failureDetail = extra(r);
    }
    cases.push({
      caseId,
      caseLabel,
      property,
      kind,
      reportContent: lines.join("\n"),
      passed: failureDetail === null,
      expectedState,
      observedState: r.state,
      observedResult: r,
      ...(failureDetail !== null ? { failureDetail } : {}),
    });
    return r;
  };

  // ---------------- Baseline (layout-agnostic) ----------------
  add("BL-01", "Pure unexplained content is not recognised", "P1", "baseline",
    ["THIS IS NOT A LABORATORY REPORT", "lorem ipsum dolor sit amet", "0000 1111 2222 3333"],
    "layout-mismatch");

  const mid = Math.max(1, Math.floor(sampleLines.length / 2));
  add("BL-02", "One injected foreign line refuses the whole report", "P1", "baseline",
    [...sampleLines.slice(0, mid), INJECTED_LINE, ...sampleLines.slice(mid)], "refusal", lineIsUnexplained(mid));

  const clean = safeEvaluate(rule, sampleLines, policy);
  const firstValue = clean.extractedValues[0];
  if (firstValue) {
    const fl = firstValue.provenance.lineNumber;
    add("BL-03", "A value replaced by @@@@ refuses the report", "P1", "baseline",
      replaceSpan(sampleLines, fl, firstValue.provenance.startOffset, firstValue.provenance.endOffset, "@@@@"),
      "refusal", lineIsUnexplained(fl));
    // A result line for a test this rule does not know (the first result line with the letters of its test
    // name replaced). A pattern broad enough to absorb it as "ignored" would let foreign results through.
    // (Claude Code, 3 Dec 2026: such an ignore pattern passed every earlier case.)
    const foreign = foreignResultLine(sampleLines[fl] ?? "", firstValue.provenance.startOffset);
    if (foreign !== null) {
      add("BL-02b", "An inserted result line for an unknown test refuses the report", "P1", "baseline",
        [...sampleLines.slice(0, mid), foreign, ...sampleLines.slice(mid)], "refusal", lineIsUnexplained(mid));
    }
  }

  add("BL-04", "Processing the same report twice is byte-identical", "P2", "baseline", sampleLines, "accepted",
    (r) => (JSON.stringify(r) === JSON.stringify(safeEvaluate(rule, sampleLines, policy)) ? null : "results differ between runs"));

  add("BL-05", "Every line is accounted for exactly once", "P3", "baseline", sampleLines, "accepted", (r) => {
    const s = r.lineAccountingSummary;
    if (s.totalLines !== sampleLines.length) return "totalLines does not equal the number of lines";
    if (s.extractedLines + s.ignoredLines + s.unexplainedLines !== s.totalLines) return "counts do not sum to total";
    if (s.lineBreakdown.some((e, i) => e.lineNumber !== i)) return "line breakdown is not one entry per line";
    return null;
  });

  for (const other of input.otherLayoutSamples ?? []) {
    if (other.layoutId === rule.layoutId) continue;
    add(`BL-06-${other.layoutId}`, `A ${other.layoutId} report is not mistaken for this layout`, "P1", "baseline",
      other.lines, "layout-mismatch");
  }

  add("BL-07", "Oversized input is refused before any matching", "P12", "baseline",
    [...sampleLines, "X".repeat(5000)], "refusal");

  // ---------------- Layout-specific mutations ----------------
  add("LS-00", "The clean onboarding sample is accepted", "P1", "layout-specific", sampleLines, "accepted", (r) => {
    for (const v of r.extractedValues) {
      const p = v.provenance;
      if (p.lineContent.slice(p.startOffset, p.endOffset) !== v.rawValue) return `provenance mismatch for ${v.measurementId}`;
    }
    return null;
  });

  // (D56, Claude Code, 4 Dec 2026) structural cases, one each so repair feedback stays bounded.
  const nonTemplate: { i: number; c: LineClassification; t: { ok: boolean; errors: string[] } }[] = rule.lineClassifications
    .map((c, i) => ({ i, c, t: parseLineTemplate(c.lineMatchExpression, c.kind, c.kind === "extract" ? c.expectedUnit : undefined) }))
    .filter((x) => !x.t.ok || (x.c.kind !== "extract" && roleProblems(x.c).length > 0))
    .map((x) => (x.t.ok && x.c.kind !== "extract" ? { ...x, t: { ...x.t, errors: roleProblems(x.c) } } : x));
  const structural = (caseId: string, caseLabel: string, problem: string | null) =>
    cases.push({ caseId, caseLabel, property: "P1", kind: "layout-specific", reportContent: sampleLines.join("\n"), passed: problem === null,
      expectedState: "accepted", observedState: clean.state, observedResult: clean, ...(problem === null ? {} : { failureDetail: problem }) });
  const slotKeys = new Set(rule.lineClassifications.flatMap((c, i) => (parseLineTemplate(c.lineMatchExpression, c.kind, c.kind === "extract" ? c.expectedUnit : undefined).fields ?? []).map((f) => `${i}:${f.name}`)));
  const slotsBySample = new Map(listFieldSlots(rule, sampleLines).map((x) => [x.key, x.sampleValues] as const));
  for (const [k, d] of Object.entries(input.fieldDeclarations ?? {})) {
    const sampleValues = slotsBySample.get(k);
    const why = !slotKeys.has(k) ? "declares a slot the rule does not have"
      : declarationShapeProblem(d) ?? (sampleValues ?? []).map((v) => declarationAllows(d, v)).find((x) => x !== null) ?? null;
    if (why) nonTemplate.push({ i: Number(k.split(":")[0]), c: rule.lineClassifications[Number(k.split(":")[0])] ?? rule.lineClassifications[0]!, t: { ok: false, errors: [`declaration ${k}: ${why}${sampleValues && !declarationShapeProblem(d) && slotKeys.has(k) ? " (the sample's own value must satisfy it)" : ""}`] } });
  }
  const candidates = new Set(optionalCandidates(rule).map((x) => x.key));
  for (const k of input.optionalConfirmed ?? []) {
    if (!candidates.has(k)) nonTemplate.push({ i: Number(k.split(":")[1] ?? 0), c: rule.lineClassifications[Number(k.split(":")[1] ?? 0)] ?? rule.lineClassifications[0]!, t: { ok: false, errors: [`optional confirmation ${k}: the rule does not propose that item as optional`] } });
  }
  structural("LS-template", "Every classification is a line template (literal anchor, typed fields, no alternation or wildcards)",
    nonTemplate.length === 0 ? null : nonTemplate.slice(0, 4).map((x) => `${x.c.kind}[${x.i}]: ${x.t.errors[0]}`).join(" | ") + (nonTemplate.length > 4 ? ` | and ${nonTemplate.length - 4} more` : ""));
  const used = new Set(clean.lineAccountingSummary.lineBreakdown.map((e) => e.classificationId).filter(Boolean));
  const unexercised = rule.lineClassifications.map((c, i) => ({ c, i, id: `${c.kind}[${i}]` }))
    .filter((x) => !used.has(x.id) && !BLANK_FORMS.has(x.c.lineMatchExpression));
  structural("LS-unexercised", "Every classification explains at least one line of the sample (the gate cannot test one that does not)",
    unexercised.length === 0 ? null : unexercised.slice(0, 4).map((x) => `${x.id} ${JSON.stringify(x.c.lineMatchExpression)} matched no sample line`).join(" | "));

  const extracts = rule.lineClassifications.filter((c): c is Extract => c.kind === "extract");
  for (const ex of extracts) {
    const v = clean.extractedValues.find((x) => x.measurementId === ex.measurementId);
    if (!v) continue; // LS-00 already fails if a required measurement is missing
    const ln = v.provenance.lineNumber;
    const line = sampleLines[ln] ?? "";
    const id = ex.measurementId;

    // Effectively required unless the rule proposes it optional AND a named reviewer confirmed that (D60).
    if (!(ex.required === false && policy.optional.includes(`measurement:${rule.lineClassifications.indexOf(ex)}`))) {
      add(`LS-${id}-removed`, `${ex.measurementName} line removed (truncation)`, "P1", "layout-specific",
        sampleLines.filter((_, i) => i !== ln), "refusal", reportsMissing(ex.measurementName));
    }
    add(`LS-${id}-nonnumeric`, `${ex.measurementName} value replaced by N/A`, "P1", "layout-specific",
      replaceSpan(sampleLines, ln, v.provenance.startOffset, v.provenance.endOffset, "N/A"), "refusal", lineIsUnexplained(ln));
    add(`LS-${id}-appended`, `Text appended to the ${ex.measurementName} line`, "P1", "layout-specific",
      replaceLine(sampleLines, ln, line + APPENDED_TEXT), "refusal", lineIsUnexplained(ln));
    add(`LS-${id}-duplicated`, `${ex.measurementName} line printed twice with another value`, "P1", "layout-specific",
      insertAfter(sampleLines, ln, line), "review");
    if (ex.plausibleRange) {
      const big = outOfRangeLike(v.rawValue, ex.plausibleRange.max);
      add(`LS-${id}-implausible`, `${ex.measurementName} = ${big} (above plausible maximum)`, "P5", "layout-specific",
        replaceSpan(sampleLines, ln, v.provenance.startOffset, v.provenance.endOffset, big), "review");
    }
    if (ex.expectedUnit !== undefined) {
      const span = unitSpan(ex, line);
      if (span) {
        add(`LS-${id}-unit`, `${ex.measurementName} unit changed from ${ex.expectedUnit} to XX`, "P1", "layout-specific",
          replaceSpan(sampleLines, ln, span.start, span.end, "XX"), "refusal", lineIsUnexplained(ln));
      }
    } else {
      // No expectedUnit: the ENGINE does not pin the unit, so the PATTERN must. Replace the first
      // non-numeric token after the value with XX. A rule that spells the unit out literally refuses
      // the altered line; a rule whose unit position is a class (\S+, [^ ]+) or an unchecked group
      // accepts it, and this case fails. Numeric trailing tokens (a reference range, 'LO - HI') are
      // not unit positions, so unitless measurements generate no case.
      const tok = tokenAfter(line, v.provenance.endOffset);
      if (tok && !/^[0-9.]+$/.test(tok.text) && tok.text !== "-") {
        add(`LS-${id}-unit-unpinned`, `${ex.measurementName}: text after the value replaced by XX (rule has no expectedUnit)`, "P1", "layout-specific",
          replaceSpan(sampleLines, ln, tok.start, tok.end, "XX"), "refusal", lineIsUnexplained(ln));
      }
    }
  }

  // Text appended to every NON-measurement line: catches over-broad patterns
  // such as ".*" on headers, which would let arbitrary content ride along.
  sampleLines.forEach((line, i) => {
    if (clean.lineAccountingSummary.lineBreakdown[i]?.classification === "extracted") return;
    add(`LS-line${i + 1}-appended`, `Text appended to line ${i + 1} (${describeLine(line)})`, "P1", "layout-specific",
      replaceLine(sampleLines, i, line + APPENDED_TEXT), "refusal", lineIsUnexplained(i));
  });

  // Truncation at either end: a print job that lost its end (or its start) while every result survived.
  // Correct rules classify the end marker / title block as footer / header, which the engine requires.
  // (Claude Code, 3 Dec 2026: before this, such a printout was accepted.)
  const resultLines = clean.extractedValues.map((x) => x.provenance.lineNumber);
  if (resultLines.length > 0) {
    const last = Math.max(...resultLines);
    const first = Math.min(...resultLines);
    if (sampleLines.slice(last + 1).some((l) => l.trim() !== "")) {
      add("LS-truncated-end", "The printout cut off right after the last result (its end is missing)", "P1", "layout-specific",
        sampleLines.slice(0, last + 1), "refusal");
    }
    if (sampleLines.slice(0, first).some((l) => l.trim() !== "")) {
      // Losing the start usually loses the layout's identifying line too: "not recognised" is equally safe.
      add("LS-truncated-start", "The printout's lines before the first result are missing", "P1", "layout-specific",
        sampleLines.slice(first), "refusal", undefined, ["layout-mismatch"]);
    }
  }

  // A template line repeated with different text (e.g. a second patient-ID
  // line): must go to a person. Only generated where the altered copy still
  // fits the SAME pattern; otherwise it is an unexplained line, already tested.
  sampleLines.forEach((line, i) => {
    const entry = clean.lineAccountingSummary.lineBreakdown[i];
    if (entry?.classification !== "ignored" || !entry.classificationId) return;
    const idx = Number(/\[(\d+)\]$/.exec(entry.classificationId)?.[1]);
    const cls = rule.lineClassifications[idx];
    const varied = varyOneDigit(line);
    if (!cls || varied === null) return;
    try {
      if (runFullMatch(compileExpression(cls.lineMatchExpression), varied) === null) return;
    } catch {
      return;
    }
    add(`LS-line${i + 1}-varied-repeat`, `Line ${i + 1} repeated with different text (${describeLine(varied)})`, "P1", "layout-specific",
      insertAfter(sampleLines, i, varied), "review", undefined, ["refusal"]); // refusal: the varied field is not approved
  });

  return finish();

  function finish(): ValidationResult {
    // BL-08 last: no evaluation in this run made an AI call.
    const aiCalls = results.reduce((n, r) => n + r.aiCallCount, 0);
    cases.push({
      caseId: "BL-08",
      caseLabel: "No AI calls during any deterministic processing in this run",
      property: "P9",
      kind: "baseline",
      reportContent: sampleLines.join("\n"),
      passed: aiCalls === 0,
      expectedState: "accepted",
      observedState: clean.state,
      observedResult: clean,
      ...(aiCalls === 0 ? {} : { failureDetail: `aiCallCount total ${aiCalls}` }),
    });

    return {
      runId: "run-" + sha256Hex(contentHash + "|" + pHash + "|" + input.ranAt).slice(0, 12),
      ruleContentHash: contentHash,
      ranAt: input.ranAt,
      passed: cases.every((c) => c.passed),
      cases,
      limitations: LIMITATIONS_DISCLAIMER,
      fieldPolicy: policy,
      policyHash: pHash,
    };
  }
}

// ---------------------------------------------------------------------------

/**
 * Extra check for a mutation case that alters or inserts line `i`: the refusal must be BECAUSE of that line.
 * A rule that absorbs the altered line under some broad pattern, and is refused only for an incidental reason
 * (for example a header that no longer matches its own pattern), has not shown that it rejects the change.
 */
function lineIsUnexplained(i: number): (r: ProcessingResult) => string | null {
  return (r) => {
    const e = r.lineAccountingSummary.lineBreakdown[i];
    if (e === undefined || e.classification === "unexplained") return null;
    return `the altered line ${i + 1} was ${e.classification} by ${e.classificationId ?? "the rule"} instead of left unexplained; a pattern absorbed the change`;
  };
}

/** Extra check for a removed-measurement case: the refusal must name the missing measurement. */
function reportsMissing(name: string): (r: ProcessingResult) => string | null {
  return (r) =>
    (r.offendingLines ?? []).some((o) => o.reason === "missing-measurement" && o.detail.includes(JSON.stringify(name)))
      ? null
      : `refused, but not for the missing ${name}`;
}

/** The result line with every letter BEFORE the value replaced by Q (an unknown test's result), or null. */
export function foreignResultLine(line: string, valueStart: number): string | null {
  const head = line.slice(0, valueStart);
  if (!/[A-Za-z]/.test(head)) return null;
  const varied = head.replace(/[A-Za-z]/g, "Q") + line.slice(valueStart);
  return varied === line ? null : varied;
}

function toReport(lines: readonly string[]): Report {
  return {
    id: "gate-case",
    submittedAt: "1970-01-01T00:00:00.000Z",
    content: lines.join("\n"),
    lines,
    sourceLabel: "validation gate (synthetic mutation)",
  };
}

/** Runs the proposal; a rule error becomes a failed (refusal-shaped) result, never an exception. */
function safeEvaluate(rule: ExtractionRule, lines: readonly string[], policy?: FieldPolicy): ProcessingResult {
  try {
    return evaluateProposal(toReport(lines), rule, policy);
  } catch (e) {
    return {
      reportId: "gate-case",
      processedAt: "1970-01-01T00:00:00.000Z",
      state: "refusal",
      aiCallCount: 0,
      extractedValues: [],
      lineAccountingSummary: {
        totalLines: lines.length,
        extractedLines: 0,
        ignoredLines: 0,
        unexplainedLines: lines.length,
        lineBreakdown: lines.map((content, i) => ({ lineNumber: i, content, classification: "unexplained" as const })),
      },
      offendingLines: [{ lineNumber: -1, content: "", reason: "unexplained", detail: (e as Error).message }],
      resolutionHint: "Gate error: " + (e as Error).message,
    };
  }
}

function replaceLine(lines: readonly string[], i: number, value: string): string[] {
  const out = [...lines];
  out[i] = value;
  return out;
}
function insertAfter(lines: readonly string[], i: number, value: string): string[] {
  const out = [...lines];
  out.splice(i + 1, 0, value);
  return out;
}
function replaceSpan(lines: readonly string[], i: number, start: number, end: number, value: string): string[] {
  const line = lines[i] ?? "";
  // Keep column alignment where possible by absorbing/adding spaces after the value.
  const after = line.slice(end);
  const gap = /^ */.exec(after)![0].length;
  const delta = value.length - (end - start);
  let rest = after;
  if (delta > 0 && gap > 1) rest = after.slice(Math.min(delta, gap - 1));
  else if (delta < 0 && gap > 0) rest = " ".repeat(-delta) + after;
  return replaceLine(lines, i, line.slice(0, start) + value + rest);
}

/** A value above `max` with the same number of fractional digits as `printed`. */
export function outOfRangeLike(printed: string, max: number): string {
  const frac = printed.includes(".") ? printed.split(".")[1]!.length : 0;
  const int = String(Math.floor(Math.abs(max)) * 10 + 9);
  return frac > 0 ? int + "." + "0".repeat(frac) : int;
}

/** The first whitespace-delimited token at or after `from`, with its span, or null. */
function tokenAfter(line: string, from: number): { text: string; start: number; end: number } | null {
  const m = /^ *(\S+)/.exec(line.slice(from));
  if (!m || m[1] === undefined) return null;
  const start = from + m[0].length - m[1].length;
  return { text: m[1], start, end: start + m[1].length };
}

function unitSpan(ex: Extract, line: string): { start: number; end: number } | null {
  try {
    const m = runFullMatch(compileExpression(ex.lineMatchExpression), line);
    const u = m?.groupOffsets.unit;
    return u && u.start >= 0 ? u : null;
  } catch {
    return null;
  }
}

/** The line with its first digit changed (d -> d+1 mod 10), or null if it has no digit. */
export function varyOneDigit(line: string): string | null {
  const i = line.search(/[0-9]/);
  if (i < 0) return null;
  return line.slice(0, i) + String((Number(line[i]) + 1) % 10) + line.slice(i + 1);
}

function describeLine(line: string): string {
  const t = line.trim();
  if (t === "") return "blank line";
  return JSON.stringify(t.length > 28 ? t.slice(0, 28) + "…" : t);
}

/**
 * (D54, Claude Code, 4 Dec 2026) the field policy for a rule. Nothing is inferred: a slot varies only if a human declared it (with a
 * type the engine validates); EVERY other slot is fixed to the value(s) the onboarding sample showed.
 */
export function buildFieldPolicy(rule: ExtractionRule, clean: ProcessingResult, declared: FieldDeclarations, optional: readonly string[] = []): FieldPolicy {
  const fixed: Record<string, string[]> = {};
  rule.lineClassifications.forEach((c, i) => {
    const t = parseLineTemplate(c.lineMatchExpression, c.kind, c.kind === "extract" ? c.expectedUnit : undefined);
    for (const f of t.fields ?? []) {
      const key = i + ":" + f.name;
      if (declared[key]) continue;
      const id = c.kind + "[" + i + "]";
      fixed[key] = [...new Set(clean.lineAccountingSummary.lineBreakdown.filter((e) => e.classificationId === id).flatMap((e) => (e.fields ?? []).filter((x) => x.name === f.name).map((x) => x.text)))].sort();
    }
  });
  const decl: FieldDeclarations = {};
  for (const k of Object.keys(declared).sort()) decl[k] = declared[k]!;
  return { versions: { ...SEMANTICS_VERSIONS }, declared: decl, fixed, optional: [...new Set(optional)].sort() };
}
