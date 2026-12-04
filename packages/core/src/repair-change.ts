/**
 * Pattern-level change summary for AI-repaired rules (Kiro, spec: ai-repair-loop task 5).
 *
 * Invariants enforced here:
 *  - Pure and deterministic: identical (before, after) gives a byte-identical
 *    summary and rendering. No clock, no randomness, no I/O. Inputs are never
 *    mutated.
 *  - Identical rules give `changed === false`. `metadata` is ignored.
 *  - Warnings are heuristic and conservative. They flag edits that may make a
 *    rule accept MORE input. The ABSENCE of a warning says nothing about the
 *    change; this module never states or implies that a change is safe or
 *    trusted, and the rendering always says so.
 *  - Nothing here gates, approves, or changes any rule state. It only informs
 *    the human reviewer.
 */
import type { ExtractionRule, LineClassification, PlausibilityCheck } from "./types.js";
import { canonicalJson } from "./rule-hash.js";
import { compileExpression, runFullMatch, type CompiledExpression } from "./expression-runner.js";

export const CHANGE_FOOTER =
  "The gate is necessary, not sufficient; no warning here does not mean the change is safe.";

export type RuleChangeWarningCode =
  | "catch-all-added"
  | "catch-all-ignore-added"
  | "layout-match-loosened"
  | "range-widened"
  | "range-removed"
  | "unit-check-removed"
  | "required-relaxed"
  | "extract-replaced"
  | "extract-removed"
  | "plausibility-check-removed"
  | "value-pattern-broadened"
  /** A header/footer (required since D45) became optional or was removed (Claude Code, 3 Dec 2026). */
  | "structural-relaxed";

export interface RuleChangeWarning {
  readonly code: RuleChangeWarningCode;
  /** Classification index, or null for rule-level warnings. */
  readonly index: number | null;
  readonly message: string;
}

export interface FieldChange {
  readonly field: string;
  /** Canonical JSON of the value, or null when absent. */
  readonly before: string | null;
  readonly after: string | null;
}

export interface ClassificationChange {
  readonly index: number;
  readonly change: "added" | "removed" | "changed";
  readonly beforeKind: LineClassification["kind"] | null;
  readonly afterKind: LineClassification["kind"] | null;
  /** For "added"/"removed": every field of the entry. For "changed": differing fields only. */
  readonly fields: readonly FieldChange[];
}

export interface PlausibilityChange {
  readonly checkId: string;
  readonly change: "added" | "removed" | "changed";
  readonly before: string | null;
  readonly after: string | null;
}

export interface RuleChangeSummary {
  readonly changed: boolean;
  readonly layoutMatchExpression: { readonly before: string; readonly after: string } | null;
  /** Names of other rule fields that differ (metadata excluded), sorted. */
  readonly otherFields: readonly string[];
  readonly classifications: readonly ClassificationChange[];
  readonly plausibilityChecks: readonly PlausibilityChange[];
  readonly warnings: readonly RuleChangeWarning[];
}

// ---- helpers ---------------------------------------------------------------

function show(v: unknown): string | null {
  if (v === undefined) return null;
  try {
    return canonicalJson(v);
  } catch {
    return "<unserializable>";
  }
}

function fieldsOf(c: LineClassification): Record<string, unknown> {
  return c as unknown as Record<string, unknown>;
}

/**
 * Counts catch-all constructs in a pattern: `.*`, `.+`, `\S*`, and negated
 * classes followed by `*` (e.g. `[^|]*`). Escapes and character-class bodies are
 * skipped so `\.*` and `[.*]` do not count. Heuristic, not a parser.
 */
export function countCatchAlls(pattern: string): number {
  let n = 0;
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i]!;
    if (c === "\\") {
      if (pattern[i + 1] === "S" && pattern[i + 2] === "*") n++;
      i += 2;
      continue;
    }
    if (c === "[") {
      const negated = pattern[i + 1] === "^";
      i++;
      while (i < pattern.length && pattern[i] !== "]") i += pattern[i] === "\\" ? 2 : 1;
      i++; // closing bracket
      if (negated && pattern[i] === "*") n++;
      continue;
    }
    if (c === "." && (pattern[i + 1] === "*" || pattern[i + 1] === "+")) n++;
    i++;
  }
  return n;
}

const WHOLE_CATCH_ALL = /^(?:\.|\\S|\\s|\\w|\\W|\\D|\\d|\[\^[^\]]*\]|\[\\s\\S\])[*+]$/;

/** True when the whole pattern is a single catch-all (optionally anchored or grouped). */
export function isCatchAllPattern(pattern: string): boolean {
  let p = pattern;
  if (p.startsWith("^")) p = p.slice(1);
  if (p.endsWith("$") && !p.endsWith("\\$")) p = p.slice(0, -1);
  for (let guard = 0; guard < 8; guard++) {
    const m = /^\((?:\?:)?(.*)\)$/.exec(p);
    if (!m) break;
    p = m[1]!;
  }
  return WHOLE_CATCH_ALL.test(p);
}

function effectiveRequired(c: LineClassification): boolean {
  return c.kind === "extract" ? c.required !== false : false;
}

// ---- classification diff ---------------------------------------------------

function diffFields(b: LineClassification, a: LineClassification): FieldChange[] {
  const bf = fieldsOf(b);
  const af = fieldsOf(a);
  const names = [...new Set([...Object.keys(bf), ...Object.keys(af)])].sort();
  const out: FieldChange[] = [];
  for (const field of names) {
    const sb = show(bf[field]);
    const sa = show(af[field]);
    if (sb !== sa) out.push({ field, before: sb, after: sa });
  }
  return out;
}

function allFields(c: LineClassification, side: "before" | "after"): FieldChange[] {
  const f = fieldsOf(c);
  return Object.keys(f)
    .filter((k) => f[k] !== undefined)
    .sort()
    .map((field) => ({ field, before: side === "before" ? show(f[field]) : null, after: side === "after" ? show(f[field]) : null }));
}

function classificationWarnings(index: number, b: LineClassification | undefined, a: LineClassification | undefined): RuleChangeWarning[] {
  const w: RuleChangeWarning[] = [];
  const add = (code: RuleChangeWarningCode, message: string) => w.push({ code, index, message });
  if (b && !a) {
    if (b.kind === "extract") add("extract-removed", `classification ${index}: extract entry "${b.measurementId}" was removed; review carefully: lines it explained are now explained by other entries or not at all.`);
    if (b.kind === "header" || b.kind === "footer") add("structural-relaxed", `classification ${index}: required ${b.kind} entry was removed; review carefully: a report missing that line may now be accepted.`);
    return w;
  }
  if (!a) return w;
  if (!b) {
    if (a.kind !== "extract" && isCatchAllPattern(a.lineMatchExpression)) {
      add("catch-all-ignore-added", `classification ${index}: new ${a.kind} entry whose pattern is a catch-all; review carefully: may accept more input.`);
    } else if (countCatchAlls(a.lineMatchExpression) > 0) {
      add("catch-all-added", `classification ${index}: new entry contains a catch-all (.*, .+, \\S*, or [^...]*); review carefully: may accept more input.`);
    }
    return w;
  }
  if ((b.kind === "header" || b.kind === "footer") && a.kind === "ignore") {
    add("structural-relaxed", `classification ${index}: required ${b.kind} became an optional ignore entry; review carefully: a report missing that line (for example one cut off before its end) may now be accepted.`);
  }
  if (b.kind === "extract" && a.kind !== "extract") {
    add("extract-replaced", `classification ${index}: extract entry "${b.measurementId}" was replaced by ${a.kind}; review carefully: the measurement is no longer extracted and its lines are explained without a value.`);
  }
  if (b.lineMatchExpression !== a.lineMatchExpression) {
    if (a.kind !== "extract" && isCatchAllPattern(a.lineMatchExpression) && !isCatchAllPattern(b.lineMatchExpression)) {
      add("catch-all-ignore-added", `classification ${index}: ${a.kind} pattern is now a catch-all; review carefully: may accept more input.`);
    } else if (countCatchAlls(a.lineMatchExpression) > countCatchAlls(b.lineMatchExpression)) {
      add("catch-all-added", `classification ${index}: pattern gained a catch-all (.*, .+, \\S*, or [^...]*); review carefully: may accept more input.`);
    }
  }
  if (b.kind === "extract" && a.kind === "extract") {
    const br = b.plausibleRange;
    const ar = a.plausibleRange;
    if (br && !ar) {
      add("range-removed", `classification ${index}: plausibleRange was removed; review carefully: values are no longer range-checked.`);
    } else if (br && ar && (ar.min < br.min || ar.max > br.max)) {
      add("range-widened", `classification ${index}: plausibleRange widened from [${br.min}, ${br.max}] to [${ar.min}, ${ar.max}]; review carefully: may accept more input.`);
    }
    if (b.expectedUnit !== undefined && a.expectedUnit === undefined) {
      add("unit-check-removed", `classification ${index}: expectedUnit was removed; review carefully: any unit text is now accepted.`);
    }
    if (effectiveRequired(b) && !effectiveRequired(a)) {
      add("required-relaxed", `classification ${index}: required turned false; review carefully: a report missing this measurement may now be accepted.`);
    }
  }
  return w;
}

// ---- differential value probe ----------------------------------------------

/**
 * Fixed, ordered, ASCII-only (plus one Arabic-Indic digit) probe tokens. The
 * order is part of the output contract; do not reorder.
 */
export const VALUE_PROBE_TOKENS: readonly string[] = [
  "1.2.3", "..", ".", "1.", ".5", "+1", "-1", "1e5", "0x1F", "1,5", "1 2", "NaN", "Infinity", "\u0663",
];

function tryCompile(pattern: string): CompiledExpression | null {
  try {
    return compileExpression(pattern);
  } catch {
    return null;
  }
}

function fullMatch(expr: CompiledExpression, line: string) {
  try {
    return runFullMatch(expr, line);
  } catch {
    return undefined; // treated as "unknown": caller skips
  }
}

/**
 * For one extract entry whose pattern changed: substitute each probe token for
 * the `value` span of the first sample line the OLD pattern fully matches, and
 * return the tokens the NEW pattern accepts but the OLD pattern rejects.
 * Returns [] on any compile/match problem. Never throws.
 */
function newlyAcceptedValueTokens(beforePattern: string, afterPattern: string, sampleLines: readonly string[]): string[] {
  const b = tryCompile(beforePattern);
  const a = tryCompile(afterPattern);
  if (!b || !a) return [];
  for (const line of sampleLines) {
    const m = fullMatch(b, line);
    if (m === undefined) return [];
    if (m === null) continue;
    const span = m.groupOffsets["value"];
    if (!span || span.start < 0 || span.end < span.start) return [];
    const out: string[] = [];
    for (const token of VALUE_PROBE_TOKENS) {
      const probe = line.slice(0, span.start) + token + line.slice(span.end);
      const mb = fullMatch(b, probe);
      const ma = fullMatch(a, probe);
      if (mb === undefined || ma === undefined) return [];
      if (ma !== null && mb === null) out.push(token);
    }
    return out;
  }
  return [];
}

// ---- main ------------------------------------------------------------------

export function summarizeRuleChange(
  before: ExtractionRule,
  after: ExtractionRule,
  sampleLines?: readonly string[],
): RuleChangeSummary {
  const warnings: RuleChangeWarning[] = [];

  const layoutChanged = before.layoutMatchExpression !== after.layoutMatchExpression;
  if (layoutChanged && countCatchAlls(after.layoutMatchExpression) > countCatchAlls(before.layoutMatchExpression)) {
    warnings.push({ code: "layout-match-loosened", index: null, message: "layoutMatchExpression gained a catch-all; review carefully: more layouts may be treated as this one." });
  }

  const otherFields: string[] = [];
  for (const f of ["ruleId", "layoutId", "layoutName", "layoutVersion"] as const) {
    if (before[f] !== after[f]) otherFields.push(f);
  }
  otherFields.sort();

  const classifications: ClassificationChange[] = [];
  const max = Math.max(before.lineClassifications.length, after.lineClassifications.length);
  for (let i = 0; i < max; i++) {
    const b = before.lineClassifications[i];
    const a = after.lineClassifications[i];
    if (b && a) {
      const fields = diffFields(b, a);
      if (fields.length === 0) continue;
      classifications.push({ index: i, change: "changed", beforeKind: b.kind, afterKind: a.kind, fields });
    } else if (a) {
      classifications.push({ index: i, change: "added", beforeKind: null, afterKind: a.kind, fields: allFields(a, "after") });
    } else if (b) {
      classifications.push({ index: i, change: "removed", beforeKind: b.kind, afterKind: null, fields: allFields(b, "before") });
    }
    warnings.push(...classificationWarnings(i, b, a));
    if (sampleLines && b && a && b.kind === "extract" && a.kind === "extract" && b.lineMatchExpression !== a.lineMatchExpression) {
      const tokens = newlyAcceptedValueTokens(b.lineMatchExpression, a.lineMatchExpression, sampleLines);
      if (tokens.length > 0) {
        warnings.push({
          code: "value-pattern-broadened",
          index: i,
          message: `classification ${i}: the new pattern now accepts value text the old pattern rejected: ${tokens.map((t) => JSON.stringify(t)).join(", ")}. Confirm this broadening is intended; the engine's own value parsing is a separate check.`,
        });
      }
    }
  }

  const plausibilityChecks: PlausibilityChange[] = [];
  const byId = (xs: readonly PlausibilityCheck[]) => new Map(xs.map((c) => [c.checkId, c] as const));
  const bm = byId(before.plausibilityChecks);
  const am = byId(after.plausibilityChecks);
  const ids = [...new Set([...bm.keys(), ...am.keys()])].sort();
  for (const id of ids) {
    const b = bm.get(id);
    const a = am.get(id);
    const sb = b ? show(b) : null;
    const sa = a ? show(a) : null;
    if (sb === sa) continue;
    const change = b && a ? "changed" : a ? "added" : "removed";
    plausibilityChecks.push({ checkId: id, change, before: sb, after: sa });
    if (change === "removed") {
      warnings.push({ code: "plausibility-check-removed", index: null, message: `plausibility check "${id}" was removed; review carefully: a cross-value check no longer applies.` });
    }
  }
  // Same checkId listed twice, or order-only differences, still count as a change.
  const orderChanged =
    plausibilityChecks.length === 0 &&
    show(before.plausibilityChecks.map((c) => c.checkId)) !== show(after.plausibilityChecks.map((c) => c.checkId));
  if (orderChanged) {
    plausibilityChecks.push({ checkId: "(order)", change: "changed", before: show(before.plausibilityChecks.map((c) => c.checkId)), after: show(after.plausibilityChecks.map((c) => c.checkId)) });
  }

  const changed =
    layoutChanged || otherFields.length > 0 || classifications.length > 0 || plausibilityChecks.length > 0;

  return {
    changed,
    layoutMatchExpression: layoutChanged ? { before: before.layoutMatchExpression, after: after.layoutMatchExpression } : null,
    otherFields,
    classifications,
    plausibilityChecks,
    warnings,
  };
}

// ---- rendering -------------------------------------------------------------

const q = (v: string | null) => (v === null ? "(absent)" : v);

export function renderRuleChange(summary: RuleChangeSummary): string {
  const lines: string[] = [];
  if (!summary.changed) {
    lines.push("No pattern changes between the failed draft and the repaired rule.");
  } else {
    lines.push("Changes between the failed draft and the repaired rule:");
    if (summary.layoutMatchExpression) {
      lines.push(`  layoutMatchExpression: ${JSON.stringify(summary.layoutMatchExpression.before)} -> ${JSON.stringify(summary.layoutMatchExpression.after)}`);
    }
    for (const f of summary.otherFields) lines.push(`  rule field changed: ${f}`);
    for (const c of summary.classifications) {
      const kind = c.change === "changed" ? (c.beforeKind === c.afterKind ? c.afterKind : `${c.beforeKind} -> ${c.afterKind}`) : (c.afterKind ?? c.beforeKind);
      lines.push(`  classification ${c.index} ${c.change} (${kind}):`);
      for (const f of c.fields) lines.push(`    ${f.field}: ${q(f.before)} -> ${q(f.after)}`);
    }
    for (const p of summary.plausibilityChecks) {
      lines.push(`  plausibility check ${p.checkId} ${p.change}: ${q(p.before)} -> ${q(p.after)}`);
    }
  }
  if (summary.warnings.length > 0) {
    lines.push("Warnings (heuristic; review carefully, may accept more input):");
    for (const w of summary.warnings) lines.push(`  - ${w.message}`);
  }
  lines.push(CHANGE_FOOTER);
  return lines.join("\n");
}
