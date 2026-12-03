/**
 * Stale reviews (Claude Code, 3 Dec 2026; decision D47). Approving the same reviewed draft twice (possible in the
 * Teach view by stepping back to "Approve") used to REVOKE the rule that the first click had just approved, leaving
 * the layout with no rule in use and an audit entry saying the rule was "superseded" by itself. Every state action
 * now refuses a record that is no longer the current one in state.
 */
import { describe, it, expect } from "vitest";
import { activeRecords, approveRecord, draftFromRecording, modifyRecord, revokeRecord, runGate, seedState, StaleReviewError } from "../state.js";
import { RECORDINGS } from "../demo/recordings.js";
import { LIPID_ONBOARD } from "../demo/samples.js";

const T = (s: number) => `2026-12-03T00:00:0${s}.000Z`;
function validatedLipid() {
  let s = seedState();
  const d = draftFromRecording(s, RECORDINGS.lipid, T(0));
  s = d.state;
  const g = runGate(s, d.draft!, LIPID_ONBOARD, T(1));
  expect(g.result.passed).toBe(true);
  return { state: g.state, record: g.record };
}
const lipid = (s: ReturnType<typeof seedState>) => s.records.filter((r) => r.rule.layoutId === "lipid");

describe("stale reviews are refused, never half-applied", () => {
  it("approving the same reviewed draft twice: the second attempt is refused and the first approval stands", () => {
    const v = validatedLipid();
    const first = approveRecord(v.state, v.record, "Alice", "scope", T(2));
    expect(activeRecords(first.state).filter((r) => r.rule.layoutId === "lipid")).toHaveLength(1);
    expect(() => approveRecord(first.state, v.record, "Alice", "scope", T(3))).toThrow(StaleReviewError);
    expect(lipid(first.state).map((r) => r.status)).toEqual(["active"]);
  });
  it("approving the now-active record again is refused by the lifecycle", () => {
    const v = validatedLipid();
    const first = approveRecord(v.state, v.record, "Alice", "scope", T(2));
    expect(() => approveRecord(first.state, first.record, "Alice", "scope", T(3))).toThrow(/not "validated"/);
  });
  it("a record changed after it was shown cannot be approved, revoked, edited or gated through the old copy", () => {
    const v = validatedLipid();
    const active = approveRecord(v.state, v.record, "Alice", "scope", T(2));
    const edited = modifyRecord(active.state, active.record, { ...active.record.rule, layoutName: "edited" }, T(3), "test");
    expect(() => revokeRecord(edited.state, active.record, "Bob", "old copy", T(4))).toThrow(StaleReviewError);
    expect(() => modifyRecord(edited.state, active.record, active.record.rule, T(4), "old copy")).toThrow(StaleReviewError);
    expect(() => runGate(edited.state, active.record, LIPID_ONBOARD, T(4))).toThrow(StaleReviewError);
    expect(() => approveRecord(edited.state, v.record, "Bob", "scope", T(4))).toThrow(StaleReviewError);
  });
  it("the current record still goes through normally", () => {
    const v = validatedLipid();
    const a = approveRecord(v.state, v.record, "Alice", "scope", T(2));
    expect(revokeRecord(a.state, a.record, "Bob", "done", T(3)).records.find((r) => r.rule.layoutId === "lipid")?.status).toBe("revoked");
  });
});
