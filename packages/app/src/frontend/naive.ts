/**
 * naive.ts — a deliberately ordinary extractor, used ONLY on the overview page
 * as a comparison. It applies the SAME approved patterns the way most
 * extractors apply patterns: it searches each line for a match and keeps
 * whatever it finds, ignoring every line that matched nothing.
 *
 * It uses the same RE2 runner as the engine (runExpression, a search) instead
 * of the engine's whole-line match (runFullMatch). That single difference is
 * the point the overview makes. (Claude Code, 1 Dec 2026.)
 */
import { compileExpression, runExpression, type ExtractionRule } from "@spoolgeist/core";

export interface NaiveResult {
  values: { name: string; value: string; unit: string | null; line: number }[];
  /** Lines no pattern touched; a search-based extractor never looks at them. */
  ignoredLines: number[];
}

export function naiveExtract(rule: ExtractionRule, lines: readonly string[]): NaiveResult {
  const extracts = rule.lineClassifications.flatMap((c) => (c.kind === "extract" ? [c] : []));
  const compiled = extracts.map((c) => ({ c, re: compileExpression(c.lineMatchExpression) }));
  const values: NaiveResult["values"] = [];
  const touched = new Set<number>();
  lines.forEach((line, i) => {
    for (const { c, re } of compiled) {
      const m = runExpression(re, line);
      const v = m?.namedGroups.value;
      if (m && v != null && !values.some((x) => x.name === c.measurementName)) {
        values.push({ name: c.measurementName, value: v, unit: m.namedGroups.unit ?? null, line: i });
        touched.add(i);
        break;
      }
    }
  });
  return { values, ignoredLines: lines.map((_, i) => i).filter((i) => !touched.has(i)) };
}
