/**
 * The "careless edit" demonstration: loosen one fixed-text pattern so it also
 * accepts anything printed after it. This is an OPERATOR edit made on request
 * and labelled as such; it exists to show that any change voids approval and
 * that the gate catches this kind of loosening.
 */
import type { ExtractionRule } from "@spoolgeist/core";

export function loosenOnePattern(rule: ExtractionRule): { rule: ExtractionRule; index: number; before: string; after: string } | null {
  const cs = rule.lineClassifications;
  for (let i = cs.length - 1; i >= 0; i--) {
    const c = cs[i]!;
    if ((c.kind === "ignore" || c.kind === "footer") && c.lineMatchExpression !== "" && !c.lineMatchExpression.endsWith(".*")) {
      const next = structuredClone(rule) as ExtractionRule;
      const after = c.lineMatchExpression + ".*";
      (next.lineClassifications[i] as { lineMatchExpression: string }).lineMatchExpression = after;
      return { rule: next, index: i, before: c.lineMatchExpression, after };
    }
  }
  return null;
}

/** "Complete Blood Count (LABSYS/370 LAB-CBC-01)" -> "Complete Blood Count". */
export function shortLayoutName(name: string) {
  return name.replace(/\s*\(.*\)$/, "");
}
