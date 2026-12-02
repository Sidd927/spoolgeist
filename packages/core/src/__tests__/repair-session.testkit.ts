/**
 * Shared builders for the repair-session limits/records tests (Kiro, spec:
 * ai-repair-loop tasks 4.4 and 4.5). Not a test file. Provides a real failed
 * draft session, event builders, a coherent attempt-plan generator, and a
 * mixed legal/illegal chunk generator (so mutations are actually reached).
 */
import fc from "fast-check";
import { runValidationGate } from "../validation-gate.js";
import { createDraft } from "../rule-lifecycle.js";
import { applyRepairEvent, createRepairSession, RepairError } from "../repair-session.js";
import type { RepairEvent, RepairFailureReason, RepairSession } from "../repair-session.js";
import { CBC_LINES, cbcRule } from "./fixtures.js";

export const NOW = "2026-11-28T12:00:00.000Z";
export const T = "2026-11-28T12:00:01.000Z";
const BMP = ["BASIC METABOLIC PANEL  *** SYNTHETIC ***", "NA   140  mmol/L", "END OF REPORT"];

export function deepFreeze<V>(o: V): V {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

// A loosened rule fails the real gate, giving a genuine failed draft.
const base = cbcRule();
const loose = {
  ...base,
  lineClassifications: [...base.lineClassifications, { kind: "ignore" as const, reason: "anything else", lineMatchExpression: ".*" }],
};
const FAILED_RECORD = deepFreeze(createDraft(loose, { kind: "recorded-ai", model: "m" }, NOW));
const FAILED_VALIDATION = deepFreeze(
  runValidationGate({ rule: loose, sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt: NOW }),
);

export const newSession = (max = 3): RepairSession => createRepairSession(FAILED_RECORD, FAILED_VALIDATION, NOW, max);

export const PROMPT_HASH = "0123456789abcdef0123456789abcdef01234567"; // 40 chars; summary shows 12

export const invoke = (feedbackHash = "fb-1", live = true, model = "model-x"): RepairEvent => ({
  type: "provider-invoked", model, live, promptHash: PROMPT_HASH, promptVersion: "pv-1", feedbackHash,
});
export const providerFailed = (errorExcerpt = "boom"): RepairEvent => ({
  type: "provider-failed", reason: "provider-failure", errorExcerpt,
});
export const parsed = (proposalHash = "prop-1"): RepairEvent => ({ type: "proposal-parsed", proposalHash });
export const gateFail = (ids: readonly string[] = ["c1"], runId = "run-f"): RepairEvent => ({
  type: "gate-completed", passed: false, runId, failingCaseIds: ids,
});
export const gatePass: RepairEvent = { type: "gate-completed", passed: true, runId: "run-p", failingCaseIds: [] };
export const notRun = (
  reason: "malformed-output" | "malformed-feedback", errors: readonly string[] = ["e"],
): RepairEvent => ({ type: "gate-not-run", reason, errors });
export const cancel: RepairEvent = { type: "cancel" };

export const run = (s: RepairSession, ...events: RepairEvent[]): RepairSession =>
  events.reduce((acc, e) => applyRepairEvent(acc, e, T), s);

/** Apply an event; an illegal transition is a RepairError (returns null), anything else is a bug. */
export function tryApply(s: RepairSession, e: RepairEvent): RepairSession | null {
  try {
    return applyRepairEvent(s, e, T);
  } catch (err) {
    if (err instanceof RepairError) return null;
    throw err;
  }
}

/** Applies events with deep-frozen sessions; returns the final session and the applied events. */
export function feed(max: number, events: readonly RepairEvent[]): { final: RepairSession; applied: RepairEvent[] } {
  let s = deepFreeze(newSession(max));
  const applied: RepairEvent[] = [];
  for (const e of events) {
    const after = tryApply(s, e);
    if (after) {
      s = deepFreeze(after);
      applied.push(e);
    }
  }
  return { final: s, applied };
}

// ---- generators ----------------------------------------------------------
export const maxArb = fc.integer({ min: 1, max: 5 });
const str = fc.constantFrom("a", "b", "fb-1", "fb-2", "ph", "x".repeat(800));

export const eventArb: fc.Arbitrary<RepairEvent> = fc.oneof(
  fc.record({ type: fc.constant("provider-invoked" as const), model: str, live: fc.boolean(), promptHash: str, promptVersion: str, feedbackHash: str }),
  fc.record({ type: fc.constant("provider-failed" as const), reason: fc.constant("provider-failure" as const), errorExcerpt: str }),
  fc.record({ type: fc.constant("proposal-parsed" as const), proposalHash: str }),
  fc.record({ type: fc.constant("gate-completed" as const), passed: fc.boolean(), runId: str, failingCaseIds: fc.array(str, { maxLength: 3 }) }),
  fc.record({
    type: fc.constant("gate-not-run" as const),
    reason: fc.constantFrom("malformed-output" as const, "malformed-feedback" as const),
    errors: fc.array(str, { maxLength: 2 }),
  }),
  fc.constant({ type: "cancel" as const }),
);

const ofType = (t: RepairEvent["type"]) => eventArb.filter((e) => e.type === t);
// Random events mixed with plausible attempt chunks so sequences routinely
// reach awaiting-gate, gate-completed, exhaustion and stall instead of mostly throwing.
const chunkArb: fc.Arbitrary<RepairEvent[]> = fc.oneof(
  eventArb.map((e) => [e]),
  fc.record({ inv: ofType("provider-invoked"), end: eventArb.filter((e) => e.type === "provider-failed" || e.type === "gate-not-run") })
    .map(({ inv, end }) => [inv, end]),
  fc.record({ inv: ofType("provider-invoked"), par: ofType("proposal-parsed"), gate: ofType("gate-completed") })
    .map(({ inv, par, gate }) => [inv, par, gate]),
);
export const mixedEventsArb = fc.array(chunkArb, { maxLength: 12 }).map((cs) => cs.flat());

// ---- coherent attempt plans (known expected outcome) ----------------------
export type Outcome = "provider-failed" | "malformed-output" | "malformed-feedback" | "gate-failed" | "pass";
export interface Plan { live: boolean; fb: string; outcome: Outcome; ids: readonly string[] }

export const REASON: Record<Exclude<Outcome, "pass">, RepairFailureReason> = {
  "provider-failed": "provider-failure",
  "malformed-output": "malformed-output",
  "malformed-feedback": "malformed-feedback",
  "gate-failed": "gate-failed",
};

export const planArb: fc.Arbitrary<Plan> = fc.record({
  live: fc.boolean(),
  fb: fc.constantFrom("fb-1", "fb-2"), // tiny alphabet so identical consecutive pairs are common
  outcome: fc.constantFrom<Outcome>("provider-failed", "malformed-output", "malformed-feedback", "gate-failed", "gate-failed", "pass"),
  ids: fc.array(fc.constantFrom("case-a", "case-b", "case-c"), { maxLength: 3 }),
});
export const plansArb = fc.array(planArb, { minLength: 1, maxLength: 8 });

export function planEvents(p: Plan, n: number): RepairEvent[] {
  const inv = invoke(p.fb, p.live);
  switch (p.outcome) {
    case "provider-failed": return [inv, providerFailed()];
    case "malformed-output": return [inv, notRun("malformed-output")];
    case "malformed-feedback": return [inv, notRun("malformed-feedback")];
    case "gate-failed": return [inv, parsed("prop-" + n), gateFail(p.ids, "run-" + n)];
    case "pass": return [inv, parsed("prop-" + n), { type: "gate-completed", passed: true, runId: "run-" + n, failingCaseIds: [] }];
  }
}

/** Independent oracle for the failure rule: exhausted > stalled > awaiting-repair. */
export function oracle(max: number, plans: readonly Plan[]): {
  status: RepairSession["status"]; used: number; live: number; consumed: Plan[];
} {
  let used = 0, live = 0;
  let prev: { fb: string; reason: RepairFailureReason } | null = null;
  const consumed: Plan[] = [];
  for (const p of plans) {
    used++;
    if (p.live) live++;
    consumed.push(p);
    if (p.outcome === "pass") return { status: "gate-passed", used, live, consumed };
    const reason = REASON[p.outcome];
    if (used >= max) return { status: "exhausted", used, live, consumed };
    if (prev && prev.fb === p.fb && prev.reason === reason) return { status: "stalled", used, live, consumed };
    prev = { fb: p.fb, reason };
  }
  return { status: "awaiting-repair", used, live, consumed };
}

/** Strips comments and string/template literals, leaving code. Shared by structural tests. */
export function stripCommentsAndStrings(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
      i++; out += '""'; continue;
    }
    out += c; i++;
  }
  return out;
}
