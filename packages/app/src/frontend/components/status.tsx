import type { ProcessingState, RuleStatus } from "@spoolgeist/core";
import { IconActive, IconCheck, IconCross, IconDraft, IconRevoked, IconUnknown, IconWarn } from "./icons.js";

export type Tone = "ok" | "bad" | "warn" | "unknown" | "neutral";

export const RESULT: Record<ProcessingState, { tone: Tone; word: string; Icon: typeof IconCheck }> = {
  accepted: { tone: "ok", word: "Accepted", Icon: IconCheck },
  refusal: { tone: "bad", word: "Refused", Icon: IconCross },
  review: { tone: "warn", word: "Needs review", Icon: IconWarn },
  "layout-mismatch": { tone: "unknown", word: "Unknown layout", Icon: IconUnknown },
};

export const RULE: Record<RuleStatus, { tone: Tone; word: string; Icon: typeof IconCheck; meaning: string }> = {
  draft: { tone: "neutral", word: "Draft", Icon: IconDraft, meaning: "Proposed but not checked. Cannot read any printout." },
  "validation-failed": { tone: "bad", word: "Failed checks", Icon: IconCross, meaning: "The gate found mutations it did not refuse. Cannot be approved." },
  validated: { tone: "warn", word: "Awaiting approval", Icon: IconWarn, meaning: "Passed the gate. Needs a named person to approve it." },
  approved: { tone: "ok", word: "Approved", Icon: IconCheck, meaning: "Approved by a named person." },
  active: { tone: "ok", word: "Active", Icon: IconActive, meaning: "Approved and in use. Reads every printout of this layout." },
  invalidated: { tone: "bad", word: "Invalidated", Icon: IconCross, meaning: "Changed after approval. Its approval no longer applies." },
  revoked: { tone: "neutral", word: "Revoked", Icon: IconRevoked, meaning: "Withdrawn by a person. Not used for any printout." },
};

export function ResultTag({ state, large }: { state: ProcessingState; large?: boolean }) {
  const r = RESULT[state];
  return <span className={`tag is-${r.tone}${large ? " is-lg" : ""}`}><r.Icon />{r.word}</span>;
}

export function RuleTag({ status }: { status: RuleStatus }) {
  const r = RULE[status];
  return <span className={`tag is-${r.tone}`} title={r.meaning}><r.Icon />{r.word}</span>;
}

export function ResultIcon({ state }: { state: ProcessingState }) {
  const r = RESULT[state];
  return <span className={`is-${r.tone}-fg`}><r.Icon title={r.word} /></span>;
}

export function fmtDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function shortHash(h: string, n = 10) {
  return h.slice(0, n);
}
