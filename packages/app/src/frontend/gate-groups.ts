/**
 * Groups validation-gate cases by the kind of attack they represent, so a
 * reviewer sees WHAT was tried before the per-case detail. Grouping uses the
 * case IDs the gate assigns (see packages/core/src/validation-gate.ts).
 */
import type { ValidationCase, ValidationResult } from "@spoolgeist/core";

export interface GateGroup {
  id: string;
  title: string;
  expectation: string;
  cases: ValidationCase[];
  passed: number;
}

const GROUPS: { id: string; title: string; expectation: string; match: (id: string) => boolean }[] = [
  { id: "structure", title: "The rule's own structure", expectation: "Every pattern is a line template (literal text, typed slots, no alternatives or wildcards), every declaration fits the sample, and every line kind appears in the sample.", match: (id) => id === "LS-template" || id === "LS-unexercised" },
  { id: "clean", title: "Clean printout and engine guarantees", expectation: "The clean sample is accepted, the same result comes back twice, every line is accounted for, and no AI is called.", match: (id) => id === "LS-00" || id === "BL-04" || id === "BL-05" || id === "BL-08" },
  { id: "appended", title: "Text slipped onto an existing line", expectation: "Words added to the end of any line must refuse the printout.", match: (id) => id.endsWith("-appended") },
  { id: "injected", title: "A foreign line inserted", expectation: "A line the rule has never seen, including a result line for a test it does not know, must refuse the printout.", match: (id) => id === "BL-02" || id === "BL-02b" },
  { id: "truncated", title: "The printout cut off", expectation: "A printout missing its end (or its start) must not be accepted, even when every result survived.", match: (id) => id.startsWith("LS-truncated") },
  { id: "value", title: "A value replaced", expectation: "A result that is not a plain number must refuse the printout.", match: (id) => id === "BL-03" || id.endsWith("-nonnumeric") },
  { id: "unit", title: "A unit changed", expectation: "A result printed in a different unit must refuse the printout.", match: (id) => id.endsWith("-unit") },
  { id: "removed", title: "A result line removed", expectation: "A missing required result must refuse the printout.", match: (id) => id.endsWith("-removed") },
  { id: "duplicated", title: "A result printed twice", expectation: "Two values for one result must go to a person.", match: (id) => id.endsWith("-duplicated") },
  { id: "implausible", title: "An implausible value", expectation: "A value outside the plausible range must go to a person.", match: (id) => id.endsWith("-implausible") },
  { id: "varied", title: "A fixed line repeated with different text", expectation: "A second, different patient-ID or footer line must go to a person.", match: (id) => id.endsWith("-varied-repeat") },
  { id: "layout", title: "Other printouts", expectation: "Unrelated text and other known layouts must not be recognised as this layout.", match: (id) => id === "BL-01" || id.startsWith("BL-06") },
  { id: "size", title: "Oversized input", expectation: "A printout beyond the size limits is refused before any matching.", match: (id) => id === "BL-07" },
];

export function groupCases(result: ValidationResult): GateGroup[] {
  const used = new Set<string>();
  const out: GateGroup[] = [];
  for (const g of GROUPS) {
    const cases = result.cases.filter((c) => !used.has(c.caseId) && g.match(c.caseId));
    cases.forEach((c) => used.add(c.caseId));
    if (cases.length) out.push({ id: g.id, title: g.title, expectation: g.expectation, cases, passed: cases.filter((c) => c.passed).length });
  }
  const rest = result.cases.filter((c) => !used.has(c.caseId));
  if (rest.length) out.push({ id: "other", title: "Other cases", expectation: "As stated per case.", cases: rest, passed: rest.filter((c) => c.passed).length });
  return out;
}

/**
 * A reader-facing label for a gate case. The two structural checks carry engine wording
 * ("literal anchor, typed fields, no alternation"); everything else is already plain.
 * Presentation only: the gate's own caseLabel, its verdict and its failure detail are unchanged.
 */
const PLAIN: Record<string, string> = {
  "LS-template": "Every pattern is fixed text plus typed fields, with no alternatives or wildcards, so the gate can test everything it accepts",
  "LS-unexercised": "Every pattern matches at least one line of the sample, so the gate can test each one",
};
export function plainCaseLabel(c: Pick<ValidationCase, "caseId" | "caseLabel">): string {
  return PLAIN[c.caseId] ?? c.caseLabel;
}
