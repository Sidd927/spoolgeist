/**
 * Human review and approval of an AI-repaired draft (scripts/review-repair.ts).
 *
 * Chain under test: failed draft -> AI repair -> COMPLETE gate (re-run here) -> rule diff -> human review ->
 * explicit approval -> approved rule bound to its content hash -> loadable and verifiable by the print listener.
 * Approval is only ever created by core's approve(); these tests assert nothing else can create one.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeRuleHash, modify, processReport, parseRuleProposal } from "@spoolgeist/core";
import type { RuleRecord } from "@spoolgeist/core";
import { usableRecords } from "../../../../capture/dist/listener.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { buildReview, parseReviewArgs, renderReview, runReview, type ReviewIo } from "../../../../../scripts/review-repair.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const T = "2026-12-03T10:00:00.000Z";
const REC_PATH = "packages/app/src/frontend/demo/recordings/cbc-repair1.json";
const recText = readFileSync(join(ROOT, REC_PATH), "utf8");
const rulesText = readFileSync(join(ROOT, "examples/demo-rules.json"), "utf8");
const SEED = readFileSync(join(ROOT, "packages/app/src/frontend/demo/fixtures/cbc-broken-seed.json"), "utf8");

/** In-memory IO; `answers` are consumed in order by ask(); `tty` controls the interactive gate. */
function makeIo(answers: string[], opts: { tty?: boolean; files?: Record<string, string> } = {}) {
  const files: Record<string, string> = { [REC_PATH]: recText, "examples/demo-rules.json": rulesText, ...(opts.files ?? {}) };
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const writes: Record<string, string> = {};
  const io: ReviewIo = {
    readText: (p) => {
      const t = writes[p] ?? files[p];
      if (t === undefined) throw new Error("ENOENT " + p);
      return t;
    },
    writeFile: (p, t) => void (writes[p] = t),
    now: () => T,
    log: (s) => void out.push(s),
    error: (s) => void err.push(s),
    isTTY: opts.tty ?? true,
    ask: async (q) => {
      asked.push(q);
      const a = answers.shift();
      if (a === undefined) throw new Error("unexpected prompt: " + q);
      return a;
    },
  };
  return { io, out: () => out.join("\n"), err: () => err.join("\n"), asked, writes };
}
const review = buildReview({ recordingText: recText, rulesText, now: T });
const hash12 = review.draft.contentHash.slice(0, 12);
// Since D54 (4 Dec 2026) the approver's NAME comes first (the person who confirms what may vary is the person who
// approves), then one confirmation per declared slot (none here), the warning count, and the hash prefix.
const GOOD_ANSWERS = () => ["Dr. Test Approver", "4", hash12];

describe("arguments: approval cannot be supplied on the command line", () => {
  it.each(["--yes", "-y", "--approve", "--approver", "--name", "--force", "--no-prompt", "--non-interactive", "--acknowledge", "--ack"])("rejects %s", (flag) => {
    const r = parseReviewArgs([REC_PATH, flag]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("cannot be given on the command line");
  });
  it("accepts the documented flags and defaults --rules", () => {
    expect(parseReviewArgs([REC_PATH, "--review-only"])).toEqual({ ok: true, args: { recording: REC_PATH, rules: "examples/demo-rules.json", reviewOnly: true, declarations: {}, optional: [] } });
    expect(parseReviewArgs([REC_PATH, "--out", "o.json", "--rules", "r.json", "--before", "b.json"]).ok).toBe(true);
  });
  it.each([[[]], [[REC_PATH, REC_PATH]], [[REC_PATH, "--out"]], [[REC_PATH, "--wat"]], [[REC_PATH, "--out", "a", "--out", "b"]]])("rejects %j", (argv) => {
    expect(parseReviewArgs(argv as string[]).ok).toBe(false);
  });
});

describe("the review is rebuilt from scratch; nothing in the recording is trusted", () => {
  it("the repaired rule is an UNAPPROVED validated draft, hashed fresh, with the complete gate re-run", () => {
    expect(review.draft.status).toBe("validated");
    expect(review.draft.approvalRecord).toBeUndefined();
    expect(review.draft.contentHash).toBe(computeRuleHash(review.draft.rule));
    expect(review.validation.passed).toBe(true);
    expect(review.validation.cases.length).toBe(53); /* 48 until 3 Dec 2026; +3 in D46 (BL-02b, LS-truncated-end/-start); +2 in D56 (LS-template, LS-unexercised). */
    expect(review.validation.ruleContentHash).toBe(review.draft.contentHash);
    expect(review.draft.proposalSource).toMatchObject({ kind: "recorded-ai", model: expect.any(String) });
  });
  it("shows what the repair changed AND what activation would change in production, with the warnings", () => {
    expect(review.changeVsBefore.warnings.length).toBe(4);
    expect(review.changeVsActive?.warnings.length).toBe(4);
    expect(review.superseded.map((r) => r.rule.ruleId)).toEqual(["rule-cbc-v1"]);
    expect(review.retained.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(review.required).toBe(4);
    const text = renderReview(review);
    expect(text).toContain("NOT APPROVED");
    expect(text).toContain("Validation success is NOT approval");
    expect(text).toContain("value-pattern-broadened");
    expect(text).toContain("Changes between the active rule and the repaired rule:");
    expect(text).toContain("You must acknowledge 4 change warning(s)");
  });
  it("serialized claims of success are ignored: extra gatePassed/status/approval fields change nothing", () => {
    const forged = JSON.stringify({ ...JSON.parse(recText), gatePassed: true, status: "active", approvalRecord: { approvedBy: "Forger", ruleContentHash: "x" }, validation: { passed: true } });
    const r = buildReview({ recordingText: forged, rulesText, now: T });
    expect(r.draft.status).toBe("validated");
    expect(r.draft.approvalRecord).toBeUndefined();
    expect(r.draft.contentHash).toBe(review.draft.contentHash);
  });
  it("a repair that FAILS the gate is reported as failed and can never be approved, even with perfect answers", async () => {
    const failing = JSON.stringify({ ...JSON.parse(recText), responseText: (JSON.parse(SEED) as { responseText: string }).responseText });
    const h = makeIo([], { files: { "failing.json": failing } });
    const pkg = buildReview({ recordingText: failing, rulesText, now: T });
    expect(pkg.validation.passed).toBe(false);
    expect(pkg.draft.status).toBe("validation-failed");
    const code = await runReview(["failing.json", "--out", "out.json"], h.io);
    expect(code).toBe(1);
    expect(h.asked).toEqual([]); // never even prompted
    expect(h.writes).toEqual({});
    expect(h.out()).toContain("FAILED");
  });
  it("an unparseable or mismatched proposal is a usage error with nothing written", async () => {
    for (const bad of [JSON.stringify({ layoutId: "cbc", responseText: "not json at all" }), JSON.stringify({ layoutId: "nope", responseText: "{}" }), "not json"]) {
      const h = makeIo([], { files: { "bad.json": bad } });
      expect(await runReview(["bad.json", "--out", "o.json"], h.io)).toBe(2);
      expect(h.writes).toEqual({});
    }
  });
});

describe("approval needs an interactive human, and every confirmation is checked", () => {
  it("--review-only prints the review and writes nothing", async () => {
    const h = makeIo([], { tty: false });
    expect(await runReview([REC_PATH, "--review-only"], h.io)).toBe(0);
    expect(h.writes).toEqual({});
    expect(h.out()).toContain("nothing was approved");
  });
  it("without a TTY approval is refused (exit 2), no prompt is shown, nothing is written", async () => {
    const h = makeIo(GOOD_ANSWERS(), { tty: false });
    expect(await runReview([REC_PATH, "--out", "approved.json"], h.io)).toBe(2);
    expect(h.asked).toEqual([]);
    expect(h.writes).toEqual({});
    expect(h.err()).toContain("interactive terminal");
  });
  it("--out is required, and must differ from --rules", async () => {
    const a = makeIo(GOOD_ANSWERS());
    expect(await runReview([REC_PATH], a.io)).toBe(2);
    const b = makeIo(GOOD_ANSWERS());
    expect(await runReview([REC_PATH, "--out", "examples/demo-rules.json"], b.io)).toBe(2);
    expect(a.writes).toEqual({});
    expect(b.writes).toEqual({});
  });
  it.each([
    ["wrong warning count", ["Dr. Test Approver", "3", hash12]],
    ["empty acknowledgement", ["Dr. Test Approver", "", hash12]],
    ["a name that is too short", ["Al", "4", hash12]],
    ["an empty name", ["   ", "4", hash12]],
    ["the wrong hash prefix", ["Dr. Test Approver", "4", "000000000000"]],
    ["a hash prefix of the OLD rule", ["Dr. Test Approver", "4", review.superseded[0]!.contentHash.slice(0, 12)]],
  ])("aborts with nothing written on %s", async (_n, answers) => {
    const h = makeIo([...answers]);
    expect(await runReview([REC_PATH, "--out", "approved.json"], h.io)).toBe(1);
    expect(h.writes).toEqual({});
    expect(h.out()).toContain("nothing was approved or written");
  });
});

describe("a confirmed approval: bound to the exact hash, audited, and usable by the print listener", () => {
  async function approved() {
    const h = makeIo(GOOD_ANSWERS());
    const code = await runReview([REC_PATH, "--out", "approved.json"], h.io);
    return { h, code, exported: JSON.parse(h.writes["approved.json"]!) as { format: string; records: RuleRecord[] }, audit: JSON.parse(h.writes["approved.json.audit.json"]!) };
  }
  it("succeeds, creates the approval through the lifecycle, and records who approved", async () => {
    const { code, exported, h } = await approved();
    expect(code).toBe(0);
    expect(exported.format).toBe("spoolgeist-rules/v1");
    const rec = exported.records.find((r) => r.rule.ruleId === review.draft.rule.ruleId)!;
    expect(rec.status).toBe("active");
    expect(rec.approvalRecord).toMatchObject({ approvedBy: "Dr. Test Approver", ruleContentHash: review.draft.contentHash, validationRunId: review.validation.runId });
    expect(rec.approvalRecord!.scopeStatement).toContain("acknowledgement of 4 change warning(s)");
    expect(rec.approvalRecord!.scopeStatement).toContain("supersedes rule-cbc-v1@");
    expect(rec.contentHash).toBe(computeRuleHash(rec.rule));
    expect(rec.history.map((e) => e.eventType)).toEqual(["created", "validation-passed", "approved", "activated"]);
    expect(rec.proposalSource).toMatchObject({ kind: "recorded-ai" });
    expect(h.out()).toContain("bound to that exact content hash");
  });
  it("the superseded rule is not exported, other layouts are kept, and the input rules file is untouched", async () => {
    const { exported, h } = await approved();
    expect(exported.records.map((r) => r.rule.layoutId).sort()).toEqual(["bmp", "cbc"]);
    expect(exported.records.filter((r) => r.rule.layoutId === "cbc").length).toBe(1);
    // Rule identity is the CONTENT HASH: the repaired rule reuses the id "rule-cbc-v1" the prompt asks the model for.
    expect(exported.records.find((r) => r.contentHash === review.superseded[0]!.contentHash)).toBeUndefined();
    expect(exported.records.find((r) => r.rule.layoutId === "cbc")!.contentHash).toBe(review.draft.contentHash);
    expect(Object.keys(h.writes).sort()).toEqual(["approved.json", "approved.json.audit.json"]);
  });
  it("the audit record is payload-free and complete", async () => {
    const { audit } = await approved();
    expect(audit).toMatchObject({ format: "spoolgeist-review-audit/v1", approvedBy: "Dr. Test Approver", ruleContentHash: review.draft.contentHash, warningsAcknowledged: 4, gate: { cases: 53, passed: true } }); /* 48 until 3 Dec 2026; +3 in D46 (BL-02b, LS-truncated-end/-start); +2 in D56 (LS-template, LS-unexercised). */
    expect(audit.warnings).toHaveLength(4);
    expect(audit.superseded[0]).toMatchObject({ ruleId: "rule-cbc-v1", status: "revoked" });
    const text = JSON.stringify(audit);
    for (const l of LAYOUT_SAMPLES.cbc.lines) if (l.trim().length > 12) expect(text.includes(l)).toBe(false);
    expect(text).not.toContain("responseText");
    expect(text).not.toContain("prompt\"");
  });
  it("the EXISTING print listener loads and verifies the exported rules, and the approved rule processes reports with zero AI calls", async () => {
    const { exported } = await approved();
    const { usable, rejected } = usableRecords(exported.records, T);
    expect(rejected).toEqual([]);
    const cbc = usable.find((r) => r.rule.layoutId === "cbc")!;
    expect(cbc.contentHash).toBe(review.draft.contentHash);
    const mk = (lines: readonly string[]) => ({ id: "r", submittedAt: T, content: lines.join("\n"), lines, sourceLabel: "t" });
    const clean = processReport(mk(LAYOUT_SAMPLES.cbc.lines), cbc);
    expect(clean.state).toBe("accepted");
    expect(clean.aiCallCount).toBe(0);
    const tampered = LAYOUT_SAMPLES.cbc.lines.map((l) => l.replace(/(HEMOGLOBIN \(HGB\) +)13\.5/, "$11.2.3"));
    expect(processReport(mk(tampered), cbc).state).toBe("refusal"); // the broadened pattern still cannot let a malformed value through
  });
  it("tampering with the approved rule afterwards invalidates it: the listener rejects it", async () => {
    const { exported } = await approved();
    const tampered = JSON.parse(JSON.stringify(exported.records)) as RuleRecord[];
    const t = tampered.find((r) => r.rule.layoutId === "cbc")!;
    (t.rule.lineClassifications[7] as { lineMatchExpression: string }).lineMatchExpression = ".*";
    const { usable, rejected } = usableRecords(tampered, T);
    expect(usable.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(rejected.join(" ")).toContain("storage-integrity-error");
  });
  it("editing an approved rule through the lifecycle clears the approval and the hash changes", async () => {
    const { exported } = await approved();
    const rec = exported.records.find((r) => r.rule.layoutId === "cbc")!;
    const edited = modify(rec, parseRuleProposal(JSON.stringify(rec.rule)).rule!, T, "test edit");
    expect(edited.status).toBe("draft");
    expect(edited.approvalRecord).toBeUndefined();
  });
});

describe("the real CLI as a subprocess", () => {
  it("--review-only exits 0 and shows the review; an approval attempt without a TTY exits 2 and writes nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "rev-"));
    const ro = spawnSync("node", ["scripts/review-repair.ts", REC_PATH, "--review-only"], { cwd: ROOT, encoding: "utf8" });
    expect(ro.status).toBe(0);
    expect(ro.stdout).toContain("REVIEW OF AN AI-REPAIRED DRAFT: NOT APPROVED");
    expect(ro.stdout).toContain("Validation gate (re-run now): PASSED, 53/53");
    const attempt = spawnSync("node", ["scripts/review-repair.ts", REC_PATH, "--out", join(dir, "o.json")], { cwd: ROOT, encoding: "utf8", input: "4\nDr. Test Approver\n" + hash12 + "\n" });
    expect(attempt.status).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("D54: declaring variable slots at review", () => {
  const DECL = ["--declare", "3:f0=code:5", "--declare", "3:f1=date", "--declare", "3:f2=time"];
  it("each declared slot is confirmed by the approver, who is recorded as the declarer", async () => {
    const h = makeIo(["Dr. Test Approver", "3:f0", "3:f1", "3:f2", "4", hash12]);
    expect(await runReview([REC_PATH, "--out", "approved.json", ...DECL], h.io)).toBe(0);
    expect(h.asked[0]).toMatch(/full name/);
    expect(h.asked.slice(1, 4).every((q) => /Type 3:f[0-2] to confirm/.test(q))).toBe(true);
    const rec = (JSON.parse(h.writes["approved.json"]!) as { records: RuleRecord[] }).records.find((r) => r.rule.layoutId === "cbc")!;
    expect(rec.fieldDeclarationsBy).toBe("Dr. Test Approver");
    expect(rec.approvalRecord!.approvedBy).toBe("Dr. Test Approver");
    expect(Object.keys(rec.fieldDeclarations!)).toEqual(["3:f0", "3:f1", "3:f2"]);
    expect(rec.approvalRecord!.policyHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("a declaration not confirmed aborts with nothing written", async () => {
    const h = makeIo(["Dr. Test Approver", "3:f0", "nope"]);
    expect(await runReview([REC_PATH, "--out", "approved.json", ...DECL], h.io)).toBe(1);
    expect(h.writes).toEqual({});
  });
  it("the review lists every slot as fixed or declared", async () => {
    const h = makeIo([], { tty: false });
    expect(await runReview([REC_PATH, "--review-only", ...DECL], h.io)).toBe(0);
    expect(h.out()).toMatch(/3:f0 +sample "00417" +VARIES: a 5-digit code/);
    expect(h.out()).toMatch(/4:f1 +sample "EAST" +fixed/);
  });
});

/* D60 (Claude Code, 4 Dec 2026): an AI draft that proposes a measurement as optional. The review lists it as REQUIRED;
   only --optional plus a typed confirmation by the approver lets it be missing, and that decision is in the approval. */
describe("D60: AI-proposed optional items in the review CLI", () => {
  const optRec = (() => {
    const d = JSON.parse(recText) as { responseText: string };
    const rule = JSON.parse(d.responseText) as { lineClassifications: { kind: string; measurementId?: string; required?: boolean }[] };
    for (const c of rule.lineClassifications) if (c.kind === "extract" && c.measurementId === "plt") c.required = false;
    return JSON.stringify({ ...d, responseText: JSON.stringify(rule) });
  })();
  const OPT = "opt-recording.json";
  const KEY = "measurement:9";
  const pkg = buildReview({ recordingText: optRec, rulesText, now: T, optional: [KEY] });
  const h12 = pkg.draft.contentHash.slice(0, 12);
  const noPlt = { lines: LAYOUT_SAMPLES.cbc.lines.filter((l) => !l.startsWith("PLATELETS")), sourceName: "t", capturedAt: T };
  const answers = (confirm: string) => ["Dr. Test Approver", confirm, String(pkg.required), h12];
  async function run(args: string[], ans: string[]) {
    const h = makeIo(ans, { files: { [OPT]: optRec } });
    const code = await runReview([OPT, "--out", "approved.json", ...args], h.io);
    const out = h.writes["approved.json"] ? (JSON.parse(h.writes["approved.json"]) as { records: RuleRecord[] }).records.find((r) => r.rule.layoutId === "cbc") : undefined;
    return { h, code, rec: out };
  }
  it("the review lists the proposed-optional measurement, as REQUIRED unless --optional is given", () => {
    expect(renderReview(buildReview({ recordingText: optRec, rulesText, now: T }))).toMatch(/measurement:9 +REQUIRED/);
    expect(renderReview(pkg)).toMatch(/measurement:9 +MAY BE MISSING \(to be confirmed\)/);
    expect(renderReview(review)).toContain("Items the AI proposed as optional: none.");
  });
  it("--optional must name an item; malformed or repeated values are usage errors", () => {
    expect(parseReviewArgs([OPT, "--optional", "plt"]).ok).toBe(false);
    expect(parseReviewArgs([OPT, "--optional", KEY, "--optional", KEY]).ok).toBe(false);
    expect(parseReviewArgs([OPT, "--review-only", "--optional", KEY])).toMatchObject({ ok: true, args: { optional: [KEY] } });
  });
  it("--optional for an item the rule does NOT propose fails the gate; nothing is prompted or written", async () => {
    const { h, code } = await run(["--optional", "line:0"], answers("line:0"));
    expect(code).toBe(1);
    expect(h.asked).toEqual([]);
    expect(h.writes).toEqual({});
  });
  it("without --optional: approved as REQUIRED, and a printout without PLT is refused", async () => {
    const { code, rec } = await run([], ["Dr. Test Approver", String(buildReview({ recordingText: optRec, rulesText, now: T }).required), h12]);
    expect(code).toBe(0);
    expect(rec!.optionalConfirmed ?? []).toEqual([]);
    expect(processReport(noPlt, rec!).state).toBe("refusal");
  });
  it("the item must be confirmed by typing its key; a wrong answer aborts with nothing written", async () => {
    const { h, code } = await run(["--optional", KEY], answers("yes"));
    expect(code).toBe(1);
    expect(h.asked[1]).toMatch(/measurement "Platelets".*may be MISSING from later printouts\. Type measurement:9 to confirm/);
    expect(h.writes).toEqual({});
  });
  it("confirmed: the approver, the item and the rule version are recorded, and its absence is accepted with a note", async () => {
    const { code, rec } = await run(["--optional", KEY], answers(KEY));
    expect(code).toBe(0);
    expect(rec).toMatchObject({ status: "active", optionalConfirmed: [KEY], fieldDeclarationsBy: "Dr. Test Approver", contentHash: pkg.draft.contentHash });
    expect(rec!.approvalRecord).toMatchObject({ approvedBy: "Dr. Test Approver", fieldPolicy: { optional: [KEY] } });
    expect(rec!.history.some((e) => e.detail.includes(`optional items confirmed ${KEY}`))).toBe(true);
    const r = processReport(noPlt, rec!);
    expect(r.state).toBe("accepted");
    expect(r.notes?.[0]?.kind).toBe("optional-measurement-absent");
    const { usable } = usableRecords([rec!], T);
    expect(usable).toHaveLength(1);
  });
});
