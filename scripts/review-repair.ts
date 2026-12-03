/**
 * review-repair.ts — human review and approval of an AI-REPAIRED draft (ai-repair-loop, release integration).
 *
 *   node scripts/review-repair.ts <repair-recording.json> [--before <failed-draft.json>] [--rules <rules.json>]
 *                                 [--out <approved-rules.json>] [--review-only]
 *
 * WHAT IT DOES. Takes a repair recording (the model's response), treats it as UNTRUSTED, and rebuilds everything from
 * scratch: parse -> createDraft -> the COMPLETE validation gate -> recordValidation. A serialized "gatePassed" field or
 * a session file is never read. It then shows the reviewer what the repair changed (against the failed draft) and what
 * activation would change in production (against the active rule it would supersede), with every change warning and what
 * each warning does and does not mean. Only then, and only from an interactive terminal, can a named human approve.
 *
 * HOW APPROVAL CAN HAPPEN. Exclusively through core's `approve()`, which creates the only ApprovalRecord. The human must
 * (1) type the number of change warnings to confirm they read them, (2) type their full name, (3) type the first 12
 * characters of the content hash, binding the approval to this exact rule version. There is NO flag, environment variable
 * or file that supplies approval, and without a TTY the tool refuses, so a script or an AI agent cannot approve.
 *
 * OUTPUT. A `spoolgeist-rules/v1` export (the format the capture listener already loads and re-verifies), written
 * atomically to --out (never over --rules), plus `<out>.audit.json`: a payload-free audit record. The browser demo is
 * NOT changed: it stays replay-only. Synthetic data only; nothing here is clinically validated.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  CHANGE_FOOTER,
  LIMITATIONS_DISCLAIMER,
  approve,
  createDraft,
  parseRuleProposal,
  recordValidation,
  renderRuleChange,
  revoke,
  runValidationGate,
  sha256Hex,
  summarizeRuleChange,
  verifyIntegrity,
  type ExtractionRule,
  type RuleChangeSummary,
  type RuleChangeWarningCode,
  type RuleRecord,
  type ValidationResult,
} from "@spoolgeist/core";
import brokenCbcSeed from "../packages/app/src/frontend/demo/fixtures/cbc-broken-seed.json" with { type: "json" };
import { LAYOUT_SAMPLES } from "../packages/app/src/frontend/demo/samples.ts";
import { SyntheticDataError, assertSyntheticSample, atomicWriteFile, buildGateInput, type LayoutId } from "./repair-draft.ts";

export const REVIEW_USAGE =
  "Usage: node scripts/review-repair.ts <repair-recording.json> [--before <failed-draft.json>] [--rules <rules.json>] [--out <approved-rules.json>] [--review-only]\n" +
  "  Approval needs an interactive terminal; no flag can supply it. --out is required to approve and must differ from --rules.";
export const DEFAULT_RULES = "examples/demo-rules.json";
const HASH_PREFIX = 12;
const MIN_NAME = 3;

export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewError";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------------------------------
export interface ReviewArgs {
  recording: string;
  before?: string;
  rules: string;
  out?: string;
  reviewOnly: boolean;
}
export type ParsedReviewArgs = { ok: true; args: ReviewArgs } | { ok: false; error: string };
const BYPASS_FLAGS = new Set(["--yes", "-y", "--approve", "--approver", "--name", "--force", "--no-prompt", "--non-interactive", "--acknowledge", "--ack"]);

export function parseReviewArgs(argv: readonly string[]): ParsedReviewArgs {
  let recording: string | undefined;
  const o: { before?: string; rules?: string; out?: string } = {};
  let reviewOnly = false;
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("-")) {
      if (BYPASS_FLAGS.has(a)) return { ok: false, error: `${a}: approval and acknowledgement cannot be given on the command line; they are typed at the interactive prompts` };
      if (seen.has(a)) return { ok: false, error: `duplicate flag ${a}` };
      if (a === "--review-only") {
        seen.add(a);
        reviewOnly = true;
        continue;
      }
      if (a !== "--before" && a !== "--rules" && a !== "--out") return { ok: false, error: `unknown flag ${a}` };
      seen.add(a);
      const v = argv[i + 1];
      if (v === undefined || v === "" || v.startsWith("--")) return { ok: false, error: `flag ${a} requires a value` };
      i++;
      if (a === "--before") o.before = v;
      else if (a === "--rules") o.rules = v;
      else o.out = v;
      continue;
    }
    if (recording !== undefined) return { ok: false, error: `unexpected extra argument "${a}"` };
    recording = a;
  }
  if (recording === undefined) return { ok: false, error: "missing <repair-recording.json>" };
  const args: ReviewArgs = { recording, rules: o.rules ?? DEFAULT_RULES, reviewOnly };
  if (o.before !== undefined) args.before = o.before;
  if (o.out !== undefined) args.out = o.out;
  return { ok: true, args };
}

// ---------------------------------------------------------------------------------------------------------------------
// Building the review: everything is recomputed; nothing in the recording is trusted
// ---------------------------------------------------------------------------------------------------------------------
export interface ReviewPackage {
  layout: LayoutId;
  recordingSha256: string;
  model: string;
  capturedAt: string;
  promptHash: string | null;
  /** The repaired rule as a validated (or validation-failed) draft, built by the real lifecycle. NEVER approved here. */
  draft: RuleRecord;
  validation: ValidationResult;
  beforeRule: ExtractionRule;
  /** Active same-layout records in --rules that approval would supersede. */
  superseded: RuleRecord[];
  /** Records in --rules that stay active (other layouts). */
  retained: RuleRecord[];
  rejectedRecords: string[];
  changeVsBefore: RuleChangeSummary;
  changeVsActive: RuleChangeSummary | null;
  /** Number of change warnings the reviewer must acknowledge: the diff against what activation replaces. */
  required: number;
}

function parseJson(text: string, what: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("not an object");
    return v as Record<string, unknown>;
  } catch (e) {
    throw new ReviewError(`${what} is not a JSON object (${e instanceof Error ? e.message : String(e)})`);
  }
}
function ruleFromResponse(json: Record<string, unknown>, what: string): ExtractionRule {
  if (typeof json.responseText !== "string") throw new ReviewError(`${what} has no string responseText`);
  const parsed = parseRuleProposal(json.responseText);
  if (!parsed.rule) throw new ReviewError(`${what}: the proposal does not parse (${parsed.errors.join("; ")})`);
  return parsed.rule;
}

export function buildReview(input: { recordingText: string; beforeText?: string; rulesText: string; now: string }): ReviewPackage {
  const rec = parseJson(input.recordingText, "the repair recording");
  const layoutId = rec.layoutId;
  if (typeof layoutId !== "string" || !Object.prototype.hasOwnProperty.call(LAYOUT_SAMPLES, layoutId)) {
    throw new ReviewError(`the recording's layoutId is not a known layout (${Object.keys(LAYOUT_SAMPLES).join(", ")})`);
  }
  const layout = layoutId as LayoutId;
  const sample = LAYOUT_SAMPLES[layout];
  assertSyntheticSample(sample.lines); // before anything else: only labelled synthetic samples are ever gated or shown

  const rule = ruleFromResponse(rec, "the repair recording");
  if (rule.layoutId !== layout) throw new ReviewError(`the repaired rule is for layout "${rule.layoutId}", not "${layout}"`);

  let beforeRule: ExtractionRule;
  if (input.beforeText !== undefined) beforeRule = ruleFromResponse(parseJson(input.beforeText, "--before"), "--before");
  else if (layout === "cbc") beforeRule = ruleFromResponse(brokenCbcSeed as Record<string, unknown>, "the built-in broken CBC seed");
  else throw new ReviewError(`--before <failed-draft.json> is required for layout "${layout}"`);

  const rulesFile = parseJson(input.rulesText, "--rules");
  if (rulesFile.format !== "spoolgeist-rules/v1" || !Array.isArray(rulesFile.records)) throw new ReviewError("--rules is not a spoolgeist-rules/v1 export");
  const superseded: RuleRecord[] = [];
  const retained: RuleRecord[] = [];
  const rejectedRecords: string[] = [];
  for (const raw of rulesFile.records as RuleRecord[]) {
    const v = verifyIntegrity(raw, input.now); // a record that no longer hashes to its approval is not trusted
    if (v.status !== "active") {
      rejectedRecords.push(`${raw.rule?.ruleId ?? "?"}: ${v.invalidationReason ?? v.status}`);
      continue;
    }
    (v.rule.layoutId === layout ? superseded : retained).push(v);
  }

  // The proposal is rebuilt as an UNTRUSTED draft through the real lifecycle, and the COMPLETE gate is re-run now.
  const source = {
    kind: "recorded-ai" as const,
    ...(typeof rec.aiModel === "string" ? { model: rec.aiModel } : {}),
    ...(typeof rec.promptHash === "string" ? { promptHash: rec.promptHash } : {}),
    ...(typeof rec.capturedAt === "string" ? { recordedAt: rec.capturedAt } : {}),
  };
  const draft0 = createDraft(rule, source, input.now);
  const validation = runValidationGate(buildGateInput(rule));
  const draft = recordValidation(draft0, validation, input.now);

  const changeVsBefore = summarizeRuleChange(beforeRule, rule, sample.lines);
  const first = superseded[0];
  const changeVsActive = first ? summarizeRuleChange(first.rule, rule, sample.lines) : null;
  return {
    layout,
    recordingSha256: sha256Hex(input.recordingText),
    model: typeof rec.aiModel === "string" ? rec.aiModel : "unknown",
    capturedAt: typeof rec.capturedAt === "string" ? rec.capturedAt : "unknown",
    promptHash: typeof rec.promptHash === "string" ? rec.promptHash : null,
    draft,
    validation,
    beforeRule,
    superseded,
    retained,
    rejectedRecords,
    changeVsBefore,
    changeVsActive,
    required: (changeVsActive ?? changeVsBefore).warnings.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What each warning means, and what it does NOT mean
// ---------------------------------------------------------------------------------------------------------------------
export const WARNING_EXPLANATIONS: Record<RuleChangeWarningCode, { meaning: string; limit: string }> = {
  "value-pattern-broadened": { meaning: "A value pattern now matches text the old pattern rejected.", limit: "The engine still refuses anything that is not a plain decimal, but the pattern no longer helps; confirm the broadening is intended." },
  "catch-all-added": { meaning: "A pattern gained a catch-all that can absorb arbitrary text.", limit: "The gate appends text to lines it knows about; it cannot probe every position a catch-all can hide content." },
  "catch-all-ignore-added": { meaning: "An ignore, header or footer entry now matches anything.", limit: "Unexplained content can be explained away as ignorable." },
  "layout-match-loosened": { meaning: "More reports may now be treated as this layout.", limit: "Layout mismatch is the first line of refusal." },
  "range-widened": { meaning: "A plausible range was widened.", limit: "Values that used to go to review may now be accepted." },
  "range-removed": { meaning: "A plausible range was removed.", limit: "No value of that measurement goes to review for implausibility." },
  "unit-check-removed": { meaning: "expectedUnit was removed from a measurement.", limit: "A changed unit may no longer be refused by the engine; only the pattern can pin it." },
  "required-relaxed": { meaning: "A measurement is no longer required.", limit: "A report missing it may now be accepted." },
  "extract-replaced": { meaning: "A measurement entry was replaced by an ignore or header entry.", limit: "The measurement is no longer extracted, yet its lines are explained." },
  "extract-removed": { meaning: "A measurement entry was removed.", limit: "Lines it explained are now explained by other entries or not at all." },
  "plausibility-check-removed": { meaning: "A cross-value check was removed.", limit: "Inconsistent values are no longer sent to review." },
  "structural-relaxed": { meaning: "A required header or footer entry became optional or was removed.", limit: "A report missing that line, for example one cut off before its end, may now be accepted." },
};

export function renderReview(p: ReviewPackage): string {
  const n = p.validation.cases.length;
  const failed = p.validation.cases.filter((c) => !c.passed).map((c) => c.caseId);
  const out: string[] = [];
  out.push("=== REVIEW OF AN AI-REPAIRED DRAFT: NOT APPROVED ===");
  out.push(`Layout: ${p.layout}   Rule hash: ${p.draft.contentHash}`);
  out.push(`Proposal: a stored model response (${p.model}, captured ${p.capturedAt}${p.promptHash ? `, prompt ${p.promptHash.slice(0, HASH_PREFIX)}` : ""}); recording sha256 ${p.recordingSha256.slice(0, HASH_PREFIX)}.`);
  out.push("It was treated as untrusted: re-parsed, rebuilt as a draft, and challenged by the COMPLETE validation gate just now. Nothing in the file was taken on trust.");
  out.push("");
  out.push(`Validation gate (re-run now): ${p.validation.passed ? "PASSED" : "FAILED"}, ${n - failed.length}/${n} cases${failed.length ? ` (failing: ${failed.join(", ")})` : ""}.`);
  out.push(`  ${LIMITATIONS_DISCLAIMER}`);
  out.push("  Validation success is NOT approval. Approval is a separate, explicit act by a named human.");
  out.push("");
  out.push("--- What the repair changed (against the failed draft) ---");
  out.push(renderRuleChange(p.changeVsBefore));
  if (p.changeVsActive && p.superseded[0]) {
    out.push("");
    out.push(`--- What activation would change in production (against active rule ${p.superseded[0].rule.ruleId}, hash ${p.superseded[0].contentHash.slice(0, HASH_PREFIX)}, which it would REVOKE) ---`);
    // renderRuleChange labels its list "failed draft"; here the baseline is the ACTIVE rule, so say so.
    out.push(renderRuleChange(p.changeVsActive).replace("Changes between the failed draft and the repaired rule:", "Changes between the active rule and the repaired rule:"));
  } else {
    out.push("");
    out.push("--- No active rule for this layout in the rules file: nothing would be superseded. ---");
  }
  const codes = [...new Set((p.changeVsActive ?? p.changeVsBefore).warnings.map((w) => w.code))];
  if (codes.length) {
    out.push("");
    out.push("What the warnings mean, and what they do not:");
    for (const c of codes) out.push(`  - ${c}: ${WARNING_EXPLANATIONS[c].meaning} Limit: ${WARNING_EXPLANATIONS[c].limit}`);
  }
  out.push("");
  out.push(p.required > 0 ? `You must acknowledge ${p.required} change warning(s) to approve.` : "No change warnings were raised. That does not mean the change is safe: read the change list above.");
  out.push(CHANGE_FOOTER);
  if (p.rejectedRecords.length) out.push(`Records in the rules file that no longer verify and are ignored: ${p.rejectedRecords.join("; ")}`);
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------------
// The interactive flow
// ---------------------------------------------------------------------------------------------------------------------
export interface ReviewIo {
  readText(p: string): string;
  writeFile(p: string, text: string): void;
  now(): string;
  log(s: string): void;
  error(s: string): void;
  /** True only when stdin AND stdout are terminals. Approval is refused otherwise. */
  isTTY: boolean;
  /** Returns the typed line; an end-of-input (Ctrl-D, closed pipe) returns "" and so fails every confirmation. */
  ask(question: string): Promise<string>;
  close?(): void;
}

export async function runReview(argv: readonly string[], io: ReviewIo): Promise<number> {
  const parsed = parseReviewArgs(argv);
  if (!parsed.ok) {
    io.error(`error: ${parsed.error}`);
    io.error(REVIEW_USAGE);
    return 2;
  }
  const a = parsed.args;
  const now = io.now();
  let pkg: ReviewPackage;
  try {
    pkg = buildReview({
      recordingText: io.readText(a.recording),
      ...(a.before !== undefined ? { beforeText: io.readText(a.before) } : {}),
      rulesText: io.readText(a.rules),
      now,
    });
  } catch (e) {
    if (e instanceof ReviewError || e instanceof SyntheticDataError) {
      io.error(`error: ${e.message}`);
      return 2;
    }
    io.error(`error: cannot read inputs (${e instanceof Error ? e.message : String(e)})`);
    return 2;
  }
  io.log(renderReview(pkg));
  if (a.reviewOnly) {
    io.log("\nReview only: nothing was approved and nothing was written.");
    return 0;
  }
  if (!pkg.validation.passed) {
    io.log("\nThe complete validation gate FAILED. A failed draft cannot be approved. Nothing was written.");
    return 1;
  }
  if (!io.isTTY) {
    io.error("\nApproval requires an interactive terminal (stdin and stdout must be a TTY); no flag or file can substitute. Nothing was approved. Use --review-only to read the review without this message.");
    return 2;
  }
  if (a.out === undefined) {
    io.error("\nerror: --out <approved-rules.json> is required to approve. Nothing was approved.");
    return 2;
  }
  if (path.resolve(a.out) === path.resolve(a.rules)) {
    io.error("\nerror: --out must differ from --rules; the input rules file is never overwritten. Nothing was approved.");
    return 2;
  }

  // --- explicit human approval: three typed confirmations -----------------------------------------------------------
  const hash12 = pkg.draft.contentHash.slice(0, HASH_PREFIX);
  io.log("\n=== APPROVAL (type each answer; anything else aborts and nothing is written) ===");
  let name: string;
  try {
    if (pkg.required > 0) {
      const ack = (await io.ask(`Type ${pkg.required} to confirm you have read the ${pkg.required} change warning(s) above: `)).trim();
      if (ack !== String(pkg.required)) {
        io.log("Warnings not acknowledged. Aborted: nothing was approved or written.");
        return 1;
      }
    }
    name = (await io.ask("Approver: type your full name: ")).trim();
    if (name.length < MIN_NAME) {
      io.log("A name of at least 3 characters is required. Aborted: nothing was approved or written.");
      return 1;
    }
    const typed = (await io.ask(`To approve exactly this rule version, type its content hash prefix (${hash12}): `)).trim();
    if (typed !== hash12) {
      io.log("The hash prefix does not match this rule version. Aborted: nothing was approved or written.");
      return 1;
    }
  } finally {
    io.close?.();
  }

  // --- the ONLY way an ApprovalRecord is made: core's approve() ----------------------------------------------------
  const supersedesText = pkg.superseded.length ? pkg.superseded.map((r) => `${r.rule.ruleId}@${r.contentHash.slice(0, HASH_PREFIX)}`).join(", ") : "none";
  const scope =
    `Synthetic data only. Not clinically validated. Approved by ${name} after the complete validation gate ` +
    `(${pkg.validation.cases.length}/${pkg.validation.cases.length} cases) and acknowledgement of ${pkg.required} change warning(s); supersedes ${supersedesText}.`;
  let approved: RuleRecord;
  try {
    approved = approve(pkg.draft, pkg.validation, name, scope, now);
  } catch (e) {
    io.error(`approval refused by the lifecycle: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  const revoked = pkg.superseded.map((r) => revoke(r, name, `superseded by ${approved.rule.ruleId} (${approved.contentHash.slice(0, HASH_PREFIX)})`, now));
  const exported = {
    format: "spoolgeist-rules/v1",
    exportedAt: now,
    note: "Approved rules exported by scripts/review-repair.ts after human review of an AI repair. Synthetic data only. Each record is re-verified against its SHA-256 on load; see each record's history, proposalSource and approvalRecord.",
    records: [...pkg.retained, approved],
  };
  const audit = {
    format: "spoolgeist-review-audit/v1",
    reviewedAt: now,
    approvedBy: name,
    layout: pkg.layout,
    ruleId: approved.rule.ruleId,
    ruleContentHash: approved.contentHash,
    recordingSha256: pkg.recordingSha256,
    model: pkg.model,
    capturedAt: pkg.capturedAt,
    gate: { runId: pkg.validation.runId, cases: pkg.validation.cases.length, passed: pkg.validation.passed },
    warningsAcknowledged: pkg.required,
    warnings: (pkg.changeVsActive ?? pkg.changeVsBefore).warnings.map((w) => ({ code: w.code, index: w.index })),
    superseded: revoked.map((r) => ({ ruleId: r.rule.ruleId, contentHash: r.contentHash, status: r.status })),
    note: "Payload-free: no prompt, response or report text.",
  };
  io.writeFile(a.out, JSON.stringify(exported, null, 2) + "\n");
  io.writeFile(`${a.out}.audit.json`, JSON.stringify(audit, null, 2) + "\n");

  // Verify what was written, from disk, the way a consumer will.
  const written = JSON.parse(io.readText(a.out)) as { records: RuleRecord[] };
  const mine = written.records.map((r) => verifyIntegrity(r, now)).find((r) => r.rule.ruleId === approved.rule.ruleId);
  if (!mine || mine.status !== "active" || mine.approvalRecord?.ruleContentHash !== mine.contentHash) {
    io.error("error: the written file does not verify. Do not use it.");
    return 1;
  }
  io.log(`\nApproved by ${name}. Rule ${approved.rule.ruleId} (hash ${hash12}) is active in ${a.out} and bound to that exact content hash.`);
  io.log(`Any later edit to the rule changes its hash and the approval no longer applies.`);
  io.log(`Audit record: ${a.out}.audit.json`);
  io.log(`Use it with the print listener:  node packages/capture/dist/cli.js --rules ${a.out}`);
  io.log("The browser demo is unchanged (replay-only).");
  return 0;
}

export function defaultReviewIo(): ReviewIo {
  // ONE interface for the whole session, read through its async iterator: lines typed or pasted ahead of a prompt are
  // buffered (a fresh interface per question would drop them), and end-of-input ends the iterator instead of throwing.
  let rl: ReturnType<typeof createInterface> | undefined;
  let lines: AsyncIterator<string> | undefined;
  return {
    readText: (p) => readFileSync(p, "utf8"),
    writeFile: (p, t) => atomicWriteFile(p, t),
    now: () => new Date().toISOString(),
    log: (s) => console.log(s),
    error: (s) => console.error(s),
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask: async (q) => {
      if (!rl) {
        rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
        lines = rl[Symbol.asyncIterator]();
      }
      process.stdout.write(q);
      try {
        const r = await lines!.next();
        return r.done ? "" : String(r.value);
      } catch {
        return ""; // aborted input counts as no confirmation
      }
    },
    close: () => rl?.close(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await runReview(process.argv.slice(2), defaultReviewIo()));
}
