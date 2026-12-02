/**
 * AI repair loop orchestrator (Kiro, spec: ai-repair-loop task 9.1).
 *
 * This is the ONLY module in the repository that may invoke a model, and it
 * does so solely through the injected `deps.invokeProvider`. Invariants:
 *   - Provider output is untrusted text. It is passed ONLY to
 *     parseRuleProposal; no claim in it (validity, approval, gate result) is
 *     ever read. It is never stored in the session or attempt records.
 *   - Core events are emitted ONLY from real results: `gate-completed` only
 *     from an actual gate return value on the parsed rule, run with the
 *     COMPLETE GateInput (no case filtering).
 *   - Feedback for attempt k+1 comes from the most recent failed
 *     ValidationResult, never a stale one.
 *   - The original record is touched only on a gate pass, via modify() +
 *     recordValidation(); the result is `validated`, never approved/active.
 *     This module never imports or calls approve().
 *   - `provider-invoked` is applied to the session BEFORE any provider call.
 *     Core enforces the attempt limit by refusing that event (RepairError), so
 *     when it refuses, no provider call is made and the error ends the run
 *     (it is never swallowed into a retry). A buggy loop therefore cannot
 *     reach a (costly, live) model without core having accounted the attempt.
 *   - `model` and `live` are the provider's declared identity
 *     (`deps.providerInfo`), fixed before the call. A provider result can
 *     never change `live`; a failed live call is still a live call.
 *   - runRepair performs no env or filesystem access except through deps.
 *   - Cancellation: isCancelled() is checked before the first attempt, after the prompt is built, IMMEDIATELY
 *     after the provider call returns (before the result is classified or parsed), after parsing and after the
 *     gate. A cancelled session never produces a validated draft and never touches the original record. An
 *     attempt that already reached the provider was a real call: it stays counted (provider-invoked) and, when
 *     recordings are enabled, is recorded as an attempt with providerError "cancelled" and NO response text.
 *     The aborted call is not a provider failure, and no partial output is ever parsed.
 *
 * Core is imported through the bare specifier so tests and the script share
 * ONE module instance (instanceof RepairError works).
 */
import {
  applyRepairEvent,
  buildRepairPrompt,
  computeRuleHash,
  createDraft,
  createRepairSession,
  FeedbackTooLargeError,
  feedbackHash,
  modify,
  parseRuleProposal,
  promptHash,
  recordValidation,
  renderRuleChange,
  repairSummary,
  REPAIR_PROMPT_VERSION,
  RepairError,
  runValidationGate,
  serializeGateFeedback,
  sha256Hex,
  summarizeRuleChange,
  type ExtractionRule,
  type GateInput,
  type ProposalSource,
  type RepairSession,
  type RepairStatus,
  type RuleRecord,
  type ValidationResult,
} from "@spoolgeist/core";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
// Imported directly (not via demo/repair-seed.ts, whose `.js` specifiers and
// extensionless JSON import do not resolve under plain Node type-stripping).
import { LAYOUT_SAMPLES } from "../packages/app/src/frontend/demo/samples.ts";
import brokenCbcSeed from "../packages/app/src/frontend/demo/fixtures/cbc-broken-seed.json" with { type: "json" };

export type LayoutId = keyof typeof LAYOUT_SAMPLES;

/** Same fixed time the app and repair-seed.ts use for gate runs (deterministic run ids). */
export const GATE_RAN_AT = "2026-11-28T00:00:00.000Z";
const RECORDINGS_DIR = "packages/app/src/frontend/demo/recordings";
const ERROR_EXCERPT_MAX = 500;

/** Intrinsic identity of the provider object: claude CLI -> live:true; mock/replay -> live:false. */
export interface ProviderInfo {
  model: string;
  live: boolean;
}

/** `model` is informational only (recorded as `reportedModel`); there is deliberately no `live` here. */
export type ProviderResult =
  | { ok: true; text: string; model?: string }
  | { ok: false; errorText: string; model?: string };

// ---------------------------------------------------------------------------
// Privacy and secret hygiene (release hardening). The repair prompt is sent to an EXTERNAL model in a live run and
// recordings are written into tracked files, so only labelled synthetic samples may ever reach either, and no secret
// may ever be stored. Core is untouched; this is the CLI layer's responsibility.
// ---------------------------------------------------------------------------

/** Thrown, before any prompt is built or sent, when a sample report is not labelled synthetic. */
export class SyntheticDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyntheticDataError";
  }
}

const SYNTHETIC_MARKER_RE = /\bSYNTHETIC\b[^\n]*\bDATA\b/i;
const ID_VALUE_RE = /\b(?:PATIENT ID|ACCT#|MRN)\s*[:#]?\s*([A-Za-z0-9-]+)/gi;
const PERSONAL_PATTERNS: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, // e-mail address
  /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/, // phone number
  /\b\d{3}-\d{2}-\d{4}\b/, // US social security number shape
];

/**
 * Refuses a sample report that is not clearly synthetic: it needs a "SYNTHETIC ... DATA" line, at least one SYN-nnn
 * identifier, only SYN- values in patient/account/MRN fields, and no e-mail, phone or SSN shapes. The message names
 * line numbers only and never echoes line content (it may be logged).
 */
export function assertSyntheticSample(lines: readonly string[]): void {
  const problems: string[] = [];
  if (!lines.some((l) => SYNTHETIC_MARKER_RE.test(l))) problems.push("no line labels the report as synthetic data");
  if (!lines.some((l) => /\bSYN-\d{3,}\b/.test(l))) problems.push("no SYN-nnn identifier");
  lines.forEach((l, i) => {
    for (const m of l.matchAll(ID_VALUE_RE)) if (!/^SYN-\d{3,}$/.test(m[1] ?? "")) problems.push(`line ${i + 1}: an identifier field does not hold a SYN- value`);
    if (PERSONAL_PATTERNS.some((p) => p.test(l))) problems.push(`line ${i + 1}: looks like personal contact data`);
  });
  if (problems.length) {
    throw new SyntheticDataError(
      "refusing to build a prompt or recording: the sample report is not clearly synthetic (" + problems.join("; ") + "). Nothing was sent or written.",
    );
  }
}

const SECRET_NAME_RE = /KEY|TOKEN|SECRET|PASSWORD|AUTH|CREDENTIAL/i;
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
// Matches NAME=value where NAME merely ENDS in a secret word (ANTHROPIC_API_KEY, db_password, X-Auth-Token).
const SECRET_ASSIGNMENT_RE = /\b([A-Za-z0-9_-]*(?:api[_-]?key|secret|token|password|passwd|authorization))(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi;

/** Values of environment variables whose NAME looks secret (and that are long enough to be one). */
export function secretValuesFromEnv(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.entries(env)
    .filter(([k, v]) => SECRET_NAME_RE.test(k) && typeof v === "string" && v.length >= 8)
    .map(([, v]) => v as string);
}

/** Scrubs well-known secret shapes, key=value assignments, and any given secret values from text before it is stored. */
export function redactSecrets(text: string, secretValues: readonly string[] = []): string {
  let out = text;
  for (const v of secretValues) if (v) out = out.split(v).join("[REDACTED]");
  for (const p of SECRET_PATTERNS) out = out.replace(p, "[REDACTED]");
  return out.replace(SECRET_ASSIGNMENT_RE, "$1$2[REDACTED]");
}

/** A model name is recorded in tracked files and passed as a CLI argument: keep it a plain identifier. */
export function isValidModelName(model: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,79}$/.test(model);
}

export interface RepairDeps {
  /** Declared up front, before any call. This is the only source of the recorded `model` and `live`. */
  providerInfo: ProviderInfo;
  /**
   * `signal` aborts an in-flight call (the child is killed); an aborted call returns `{ok:false, errorText:"cancelled"}`.
   * Optional so simple fakes can ignore it.
   */
  invokeProvider(prompt: string, signal?: AbortSignal): ProviderResult | Promise<ProviderResult>;
  /** Passed to invokeProvider. The CLI aborts it on the first SIGINT/SIGTERM. */
  signal?: AbortSignal;
  now(): string;
  isCancelled(): boolean;
  writeFile(path: string, text: string): void;
  /** Defaults to the real runValidationGate. Injectable so tests can spy; must be the real gate in production. */
  runGate?: (input: GateInput) => ValidationResult;
  /** Secret values (from the environment) scrubbed from provider error text before it is stored. Supplied by the CLI layer. */
  secretValues?: readonly string[];
}

export interface RepairOptions {
  layout: LayoutId;
  maxAttempts?: number;
  /** Untrusted response text of the initial draft (e.g. a --from-recording responseText). Default: the broken CBC seed. */
  initialResponseText?: string;
  /** Start from an existing record (core eligibility is enforced; ineligible records throw RepairError before any provider call). */
  initial?: { record: RuleRecord; validation?: ValidationResult };
  /** When set, writes the session file (and recordings if `record`) into this directory via deps.writeFile at session end. */
  outDir?: string;
  record?: boolean;
}

export interface RepairRecording {
  path: string;
  /** JSON text. May contain the prompt and the raw response (declared recording content), never stored in the session. */
  text: string;
}

export type RepairFinalStatus = RepairStatus | "nothing-to-repair";

export interface RepairOutcome {
  session: RepairSession | null;
  record: RuleRecord;
  recordings: readonly RepairRecording[];
  sessionFile: RepairRecording | null;
  summaryText: string;
  /** Number of change-summary warnings shown to the approver (0 when nothing passed). No warning is not a safety claim. */
  changeWarningCount: number;
  finalStatus: RepairFinalStatus;
}

function otherSamples(layoutId: string) {
  return Object.values(LAYOUT_SAMPLES).filter((s) => s.layoutId !== layoutId);
}

/** The same GateInput construction as the app (state.ts) and demo/repair-seed.ts. */
export function buildGateInput(rule: ExtractionRule, ranAt: string = GATE_RAN_AT): GateInput {
  const id = rule.layoutId as LayoutId;
  const sample = LAYOUT_SAMPLES[id];
  if (!sample) throw new Error(`unknown layout "${rule.layoutId}"`);
  return { rule, sampleLines: sample.lines, otherLayoutSamples: otherSamples(id), ranAt };
}

const failingIds = (r: ValidationResult): string[] => r.cases.filter((c) => !c.passed).map((c) => c.caseId);

const NEXT_STEP_HEADER = "Next step (human approval required):";

export async function runRepair(options: RepairOptions, deps: RepairDeps): Promise<RepairOutcome> {
  const runGate = deps.runGate ?? runValidationGate;
  const sample = LAYOUT_SAMPLES[options.layout];
  if (!sample) throw new Error(`unknown layout "${String(options.layout)}"`);
  assertSyntheticSample(sample.lines); // before anything is built, sent to a model, or written
  const t0 = deps.now();

  // --- 1. initial failed draft -------------------------------------------
  let record0: RuleRecord;
  if (options.initial) {
    record0 = options.initial.record;
  } else {
    const text = options.initialResponseText ?? (brokenCbcSeed as { responseText: string }).responseText;
    const parsed = parseRuleProposal(text);
    if (!parsed.rule) throw new Error("initial draft does not parse: " + parsed.errors.join("; "));
    const src: ProposalSource = { kind: "operator" };
    record0 = createDraft(parsed.rule, src, t0);
  }
  const validation0 = options.initial?.validation ?? runGate(buildGateInput(record0.rule));
  const startable = record0.status === "draft" || record0.status === "validation-failed";
  if (startable && validation0.passed && validation0.ruleContentHash === record0.contentHash) {
    return {
      session: null,
      record: record0,
      recordings: [],
      sessionFile: null,
      summaryText: "Nothing to repair: the draft already passes the complete validation gate. No AI call was made.",
      changeWarningCount: 0,
      finalStatus: "nothing-to-repair",
    };
  }
  // Only a draft is re-validated here; ineligible statuses go straight to
  // createRepairSession, which throws RepairError before any provider call.
  const failedRecord: RuleRecord =
    record0.status === "draft" && validation0.ruleContentHash === record0.contentHash
      ? recordValidation(record0, validation0, t0)
      : record0;
  let session = createRepairSession(failedRecord, validation0, t0, options.maxAttempts);

  // --- 2. loop -------------------------------------------------------------
  let latestFailed: ValidationResult = validation0; // most recent FAILED gate result
  let finalRecord: RuleRecord = failedRecord; // changes only on a gate pass
  let passedRule: ExtractionRule | null = null;
  const recordings: RepairRecording[] = [];

  const cancelNow = (): void => {
    session = applyRepairEvent(session, { type: "cancel" }, deps.now());
  };
  const reachedProvider = (attempt: number, data: Record<string, unknown>): void => {
    recordings.push({
      path: `${RECORDINGS_DIR}/${options.layout}-repair${attempt}.json`,
      text: JSON.stringify({ layoutId: sample.layoutId, attempt, ...data }, null, 2) + "\n",
    });
  };

  const { model, live } = deps.providerInfo;

  while (session.status === "awaiting-repair") {
    // feedback from the MOST RECENT failed result
    let feedbackFailed = false;
    let prompt = "";
    let fbHash = "";
    try {
      const fb = serializeGateFeedback(latestFailed);
      fbHash = feedbackHash(fb);
      prompt = buildRepairPrompt({
        layoutId: sample.layoutId,
        layoutName: sample.layoutName,
        createdAt: GATE_RAN_AT,
        sampleLines: sample.lines,
        feedback: fb,
        attempt: session.attemptsUsed + 1,
        maxAttempts: session.maxAttempts,
      });
    } catch (e) {
      if (!(e instanceof FeedbackTooLargeError)) throw e;
      feedbackFailed = true;
    }

    if (deps.isCancelled()) {
      cancelNow();
      break;
    }

    if (feedbackFailed) {
      // No prompt was built and no provider is called. The attempt is still counted (core requires
      // provider-invoked first), with sentinels that cannot be mistaken for real hashes.
      const stub = {
        model: "none",
        live: false,
        promptHash: "n/a:no-prompt-built",
        promptVersion: "none",
        feedbackHash: "n/a:feedback-too-large",
      };
      session = applyRepairEvent(session, { type: "provider-invoked", ...stub }, deps.now());
      session = applyRepairEvent(session, { type: "gate-not-run", reason: "malformed-feedback", errors: ["feedback too large"] }, deps.now());
      continue;
    }

    const pHash = promptHash(prompt);
    // Core must accept provider-invoked BEFORE any provider call. It throws RepairError when the attempt
    // limit is reached or the state is wrong; that propagates and ends the run with no provider call.
    session = applyRepairEvent(
      session,
      { type: "provider-invoked", model, live, promptHash: pHash, promptVersion: REPAIR_PROMPT_VERSION, feedbackHash: fbHash },
      deps.now(),
    );
    const attemptNo = session.attemptsUsed;

    // Provider call. Anything thrown (sync or async) is a provider failure, unless the run was cancelled.
    let result: ProviderResult;
    try {
      result = await deps.invokeProvider(prompt, deps.signal);
    } catch (e) {
      result = { ok: false, errorText: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    }
    // Checked BEFORE classifying: an aborted call is a cancellation, not a provider failure, and whatever the
    // provider returned (possibly partial) is neither parsed nor stored. The attempt stays counted.
    if (deps.isCancelled()) {
      reachedProvider(attemptNo, { model, live, promptVersion: REPAIR_PROMPT_VERSION, promptHash: pHash, prompt, repair: { feedbackHash: fbHash }, providerError: "cancelled" });
      cancelNow();
      break;
    }
    if (typeof result !== "object" || result === null || typeof (result as { ok?: unknown }).ok !== "boolean") {
      result = { ok: false, errorText: "provider returned a malformed result object" };
    }
    const reportedModel = typeof result.model === "string" && result.model ? { reportedModel: result.model } : {};

    if (!result.ok) {
      const excerpt = redactSecrets(String(result.errorText ?? ""), deps.secretValues).slice(0, ERROR_EXCERPT_MAX);
      reachedProvider(attemptNo, { model, live, ...reportedModel, promptVersion: REPAIR_PROMPT_VERSION, promptHash: pHash, prompt, repair: { feedbackHash: fbHash }, providerError: excerpt });
      session = applyRepairEvent(session, { type: "provider-failed", reason: "provider-failure", errorExcerpt: excerpt }, deps.now());
      continue;
    }

    // Untrusted text: record only hash+length in the session-visible path.
    const text = typeof result.text === "string" ? result.text : "";
    reachedProvider(attemptNo, {
      capturedAt: deps.now(),
      aiModel: model,
      ...reportedModel,
      via: live ? "live provider" : "replayed/mock provider (not a live call)",
      promptVersion: REPAIR_PROMPT_VERSION,
      promptHash: pHash,
      prompt,
      responseText: text,
      repair: { feedbackHash: fbHash, responseSha256: sha256Hex(text), responseLength: text.length },
    });

    const parsed = parseRuleProposal(text);
    if (!parsed.rule) {
      session = applyRepairEvent(session, { type: "gate-not-run", reason: "malformed-output", errors: parsed.errors }, deps.now());
      continue;
    }
    const rule = parsed.rule;
    session = applyRepairEvent(session, { type: "proposal-parsed", proposalHash: computeRuleHash(rule) }, deps.now());

    if (deps.isCancelled()) {
      cancelNow();
      break;
    }

    // The COMPLETE gate on the parsed rule: same GateInput construction, no case filtering.
    const gateResult = runGate(buildGateInput(rule));

    if (deps.isCancelled()) {
      cancelNow();
      break;
    }

    session = applyRepairEvent(
      session,
      { type: "gate-completed", passed: gateResult.passed, runId: gateResult.runId, failingCaseIds: failingIds(gateResult) },
      deps.now(),
    );

    if (gateResult.passed) {
      // Only here is the record touched: new draft via modify(), then validated.
      const now = deps.now();
      const modified = modify(failedRecord, rule, now, `AI repair attempt ${attemptNo}`);
      const source: ProposalSource = { kind: live ? "live-ai" : "recorded-ai", model, promptHash: pHash, recordedAt: now };
      finalRecord = recordValidation({ ...modified, proposalSource: source }, gateResult, now);
      passedRule = rule;
    } else {
      latestFailed = gateResult;
    }
  }

  // --- 3. results ----------------------------------------------------------
  const summaryParts: string[] = [repairSummary(session)];
  let changeWarningCount = 0;
  if (session.status === "gate-passed" && passedRule) {
    const change = summarizeRuleChange(failedRecord.rule, passedRule, sample.lines);
    changeWarningCount = change.warnings.length;
    summaryParts.push(renderRuleChange(change));
    summaryParts.push(
      `${NEXT_STEP_HEADER} the proposed draft (content hash ${finalRecord.contentHash.slice(0, 12)}) is a validated draft. ` +
        "A named human must review the changes above and approve this exact rule version before it can be used. " +
        "Nothing has been approved.",
    );
  }
  const sessionFile: RepairRecording = {
    path: `${RECORDINGS_DIR}/${options.layout}-repair-session.json`,
    text: JSON.stringify(session, null, 2) + "\n",
  };

  if (options.outDir !== undefined) {
    const dir = options.outDir.replace(/\/+$/, "");
    const base = (p: string) => `${dir}/${p.slice(p.lastIndexOf("/") + 1)}`;
    if (options.record) for (const r of recordings) deps.writeFile(base(r.path), r.text);
    deps.writeFile(base(sessionFile.path), sessionFile.text);
  }

  return {
    session,
    record: finalRecord,
    recordings,
    sessionFile,
    summaryText: summaryParts.join("\n"),
    changeWarningCount,
    finalStatus: session.status,
  };
}

// ---------------------------------------------------------------------------
// CLI layer (task 9.2). Everything above is pure orchestration; env, process,
// subprocess and filesystem access live ONLY below. Nothing here runs on import.
//   - The real provider is `claude -p` via async, abortable execFile: argument
//     array, no shell, no API keys, no env passthrough beyond execFile's default.
//     (A synchronous call would block the event loop so SIGINT could not be handled.)
//   - Provider errorText never contains the prompt (it goes over stdin only).
//   - Output files are written at session end via temp file + rename.
//   - A live provider is never used unless `claude` was found runnable BEFORE
//     any session started; otherwise exit 2 with no session and no live call.
//   - Exit 0 means a validated DRAFT awaiting a named human; never approval.
// ---------------------------------------------------------------------------
export const USAGE =
  "Usage: node scripts/repair-draft.ts <layout> (--live | --mock-provider <executable-or-json-file>) [--from-recording <file>] [--max-attempts N] [--record] [--out-dir <dir>]\n  --live makes REAL model calls (claude CLI); --mock-provider replays canned responses. Exactly one is required.";
export const DEFAULT_MODEL = "claude-sonnet-5-5"; // same default as scripts/record-drafts.ts
const PROVIDER_TIMEOUT_MS = 180_000;
const MAX_BUFFER = 10 * 1024 * 1024;
export interface CliArgs {
  layout: LayoutId;
  fromRecording?: string;
  maxAttempts?: number;
  mockProvider?: string;
  /** Explicit opt-in to REAL model calls. Never implied by omission. */
  live: boolean;
  record: boolean;
  outDir?: string;
}
export type ParsedArgs = { ok: true; args: CliArgs } | { ok: false; error: string };
/** Pure argv parser (argv EXCLUDES node and the script path). Strict: unknown flags, duplicates and missing values are errors. */
export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let layout: string | undefined;
  const o: { fromRecording?: string; maxAttempts?: number; mockProvider?: string; outDir?: string } = {};
  let record = false;
  let live = false;
  const seen = new Set<string>();
  const valueFlags = new Set(["--from-recording", "--max-attempts", "--mock-provider", "--out-dir"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      if (seen.has(a)) return { ok: false, error: `duplicate flag ${a}` };
      if (a === "--record") {
        seen.add(a);
        record = true;
        continue;
      }
      if (a === "--live") {
        seen.add(a);
        live = true;
        continue;
      }
      if (!valueFlags.has(a)) return { ok: false, error: `unknown flag ${a}` };
      seen.add(a);
      const v = argv[i + 1];
      if (v === undefined || v === "" || v.startsWith("--")) return { ok: false, error: `flag ${a} requires a value` };
      i++;
      if (a === "--from-recording") o.fromRecording = v;
      else if (a === "--mock-provider") o.mockProvider = v;
      else if (a === "--out-dir") o.outDir = v;
      else {
        if (!/^\d{1,6}$/.test(v)) return { ok: false, error: `--max-attempts must be an integer, got "${v}"` };
        o.maxAttempts = Number(v);
      }
      continue;
    }
    if (a.startsWith("-")) return { ok: false, error: `unknown flag ${a}` };
    if (layout !== undefined) return { ok: false, error: `unexpected extra argument "${a}"` };
    layout = a;
  }
  if (layout === undefined) return { ok: false, error: "missing <layout>" };
  if (!Object.prototype.hasOwnProperty.call(LAYOUT_SAMPLES, layout)) {
    return { ok: false, error: `unknown layout "${layout}" (expected one of: ${Object.keys(LAYOUT_SAMPLES).join(", ")})` };
  }
  if (live && o.mockProvider !== undefined) return { ok: false, error: "--live and --mock-provider are mutually exclusive" };
  if (!live && o.mockProvider === undefined) {
    return { ok: false, error: "choose a provider explicitly: --live (REAL model calls) or --mock-provider <file> (replay); a real call is never the default" };
  }
  const args: CliArgs = { layout: layout as LayoutId, live, record };
  if (o.fromRecording !== undefined) args.fromRecording = o.fromRecording;
  if (o.maxAttempts !== undefined) args.maxAttempts = o.maxAttempts;
  if (o.mockProvider !== undefined) args.mockProvider = o.mockProvider;
  if (o.outDir !== undefined) args.outDir = o.outDir;
  return { ok: true, args };
}
/** Async exec. `opts.input` is written to stdin; `opts.signal` aborts (child killed, rejects with an AbortError). */
type ExecFn = (file: string, args: string[], opts: Record<string, unknown>) => string | Promise<string>;
const realExec: ExecFn = (file, args, opts) =>
  new Promise<string>((resolve, reject) => {
    const { input, signal, ...rest } = opts as { input?: string; signal?: AbortSignal } & Record<string, unknown>;
    const abortError = (): Error => Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" });
    if (signal?.aborted) return reject(abortError());
    // No shell; execFile kills the child on abort. We also reject immediately instead of waiting for stdio to
    // close (a grandchild holding the pipe would otherwise delay cancellation).
    const child = execFile(file, args, { ...rest, ...(signal ? { signal } : {}) } as never, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr: String(stderr ?? "") })) : resolve(String(stdout))));
    signal?.addEventListener("abort", () => reject(abortError()), { once: true });
    child.stdin?.on("error", () => {
      /* child exited before reading stdin; the exit status reports the failure */
    });
    child.stdin?.end(input ?? "");
  });
const isAbort = (e: unknown, signal?: AbortSignal): boolean =>
  signal?.aborted === true || (e as { name?: unknown; code?: unknown } | null)?.name === "AbortError" || (e as { code?: unknown } | null)?.code === "ABORT_ERR";
const CANCELLED: ProviderResult = { ok: false, errorText: "cancelled" };
function execFailure(e: unknown): string {
  const err = e as { code?: unknown; status?: unknown; signal?: unknown; stderr?: unknown; killed?: unknown };
  if (err && (err.code === "ETIMEDOUT" || err.killed === true)) return "provider timed out";
  if (err && err.code === "ENOENT") return "provider executable not found";
  // Stored in the recording and session, so bounded here AND redacted by runRepair before it is kept.
  const stderr = typeof err?.stderr === "string" ? err.stderr.trim().slice(0, 300) : "";
  // execFile (async) reports the exit status in err.code; execFileSync used err.status.
  const status = typeof err?.code === "number" ? err.code : typeof err?.status === "number" ? err.status : undefined;
  const how = status !== undefined ? `exit status ${status}` : err?.signal ? `signal ${String(err.signal)}` : "failed to run";
  return `provider ${how}` + (stderr ? `: ${stderr}` : "");
}
/** Real provider: `claude -p`, exactly as scripts/record-drafts.ts, plus a timeout. */
export function createClaudeProvider(model: string, exec: ExecFn = realExec): RepairDeps["invokeProvider"] {
  return async (prompt, signal) => {
    let out: string;
    try {
      out = await exec("claude", ["-p", "--model", model, "--output-format", "json", "--tools", ""], {
        input: prompt,
        encoding: "utf8",
        maxBuffer: MAX_BUFFER,
        timeout: PROVIDER_TIMEOUT_MS,
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      return isAbort(e, signal) ? CANCELLED : { ok: false, errorText: execFailure(e) };
    }
    if (signal?.aborted) return CANCELLED;
    let parsed: { result?: unknown; is_error?: unknown };
    try {
      parsed = JSON.parse(out) as typeof parsed;
    } catch {
      return { ok: false, errorText: "provider output was not valid JSON" };
    }
    if (parsed === null || typeof parsed !== "object") return { ok: false, errorText: "provider output was not a JSON object" };
    if (parsed.is_error) return { ok: false, errorText: "provider reported is_error" };
    if (typeof parsed.result !== "string" || parsed.result.trim() === "") return { ok: false, errorText: "provider returned an empty or non-string result" };
    return { ok: true, text: parsed.result };
  };
}
/** Mock provider: `.json` = canned `{text}|{error}` responses replayed in order; anything else = executable (stdin prompt, stdout response). */
export function createMockProvider(path: string, readText: (p: string) => string = (p) => readFileSync(p, "utf8"), exec: ExecFn = realExec): RepairDeps["invokeProvider"] {
  if (path.toLowerCase().endsWith(".json")) {
    const canned: unknown = JSON.parse(readText(path));
    if (!Array.isArray(canned)) throw new Error("mock provider JSON must be an array of {text}|{error}");
    for (const c of canned) {
      const r = c as { text?: unknown; error?: unknown };
      if (c === null || typeof c !== "object" || (typeof r.text !== "string") === (typeof r.error !== "string")) {
        throw new Error("mock provider JSON entries must each be {text: string} or {error: string}");
      }
    }
    let i = 0;
    return () => {
      if (i >= canned.length) return { ok: false, errorText: "mock responses exhausted" };
      const r = canned[i++] as { text?: string; error?: string };
      return typeof r.text === "string" ? { ok: true, text: r.text } : { ok: false, errorText: String(r.error) };
    };
  }
  return async (prompt, signal) => {
    try {
      const out = await exec(path, [], { input: prompt, encoding: "utf8", maxBuffer: MAX_BUFFER, timeout: PROVIDER_TIMEOUT_MS, ...(signal ? { signal } : {}) });
      return signal?.aborted ? CANCELLED : { ok: true, text: out };
    } catch (e) {
      return isAbort(e, signal) ? CANCELLED : { ok: false, errorText: execFailure(e) };
    }
  };
}
/** File operations used by the atomic writer (injectable so tests can simulate failures). */
export interface FsOps {
  mkdir(dir: string): void;
  write(path: string, text: string): void;
  rename(from: string, to: string): void;
  unlink(path: string): void;
}
const realFs: FsOps = {
  mkdir: (d) => void mkdirSync(d, { recursive: true }),
  write: (p, t) => writeFileSync(p, t),
  rename: renameSync,
  unlink: unlinkSync,
};
/** ONE write per file to a temp name in the same directory, then rename. The temp file is removed on failure; the target is never partial. */
export function atomicWriteFile(path: string, text: string, fs: FsOps = realFs): void {
  const slash = path.lastIndexOf("/");
  if (slash > 0) fs.mkdir(path.slice(0, slash));
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    fs.write(tmp, text);
    fs.rename(tmp, path);
  } catch (e) {
    try {
      fs.unlink(tmp);
    } catch {
      /* temp may not exist */
    }
    throw e;
  }
}
/** Is the `claude` CLI runnable? (Cannot verify authentication; a call may still fail and is then recorded as a provider failure.) */
export function defaultCheckClaude(): boolean {
  try {
    execFileSync("claude", ["--version"], { timeout: 10_000, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
export interface CliIo {
  /** Only this layer reads env. */
  env: Record<string, string | undefined>;
  log(line: string): void;
  error(line: string): void;
  checkClaude(): boolean;
  /** Overrides the provider constructors (tests). */
  makeLiveProvider?(model: string): RepairDeps["invokeProvider"];
  makeMockProvider?(path: string): RepairDeps["invokeProvider"];
  readText(path: string): string;
  writeFile(path: string, text: string): void;
  now(): string;
  isCancelled(): boolean;
  /** Aborted by the CLI on the first SIGINT/SIGTERM; forwarded to the provider. */
  signal?: AbortSignal;
}
export function defaultCliIo(isCancelled: () => boolean, signal?: AbortSignal): CliIo {
  return {
    ...(signal ? { signal } : {}),
    env: process.env,
    log: (l) => console.log(l),
    error: (l) => console.error(l),
    checkClaude: defaultCheckClaude,
    readText: (p) => readFileSync(p, "utf8"),
    writeFile: (p, t) => atomicWriteFile(p, t),
    now: () => new Date().toISOString(),
    isCancelled,
  };
}
const usageError = (io: CliIo, msg: string): number => {
  io.error(`error: ${msg}`);
  io.error(USAGE);
  return 2;
};
/** Runs the CLI; returns the exit code (0 pass/nothing-to-repair, 1 exhausted/stalled/cancelled/write failure, 2 ineligible/usage/unavailable). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) return usageError(io, parsed.error);
  const a = parsed.args;
  if (a.record && a.mockProvider !== undefined && a.outDir === undefined) {
    return usageError(io, "--record with --mock-provider requires --out-dir (mock runs never write into demo/recordings)");
  }
  // initial draft
  let initialResponseText: string | undefined;
  if (a.fromRecording !== undefined) {
    try {
      const rec = JSON.parse(io.readText(a.fromRecording)) as { responseText?: unknown; layoutId?: unknown };
      if (typeof rec.responseText !== "string") return usageError(io, `${a.fromRecording}: no string responseText`);
      if (rec.layoutId !== undefined && rec.layoutId !== LAYOUT_SAMPLES[a.layout].layoutId) {
        return usageError(io, `${a.fromRecording}: recording is for layout "${String(rec.layoutId)}", not "${a.layout}"`);
      }
      initialResponseText = rec.responseText;
    } catch (e) {
      return usageError(io, `cannot read recording ${a.fromRecording}: ${e instanceof Error ? e.message : String(e)}`);
    }
  } else if (a.layout !== "cbc") {
    return usageError(io, `no broken-seed fixture exists for "${a.layout}"; pass --from-recording <file>`);
  }
  // provider (live availability is checked BEFORE any session starts)
  let providerInfo: ProviderInfo;
  let invokeProvider: RepairDeps["invokeProvider"];
  if (a.mockProvider !== undefined) {
    providerInfo = { model: "mock", live: false };
    try {
      invokeProvider = (io.makeMockProvider ?? ((p) => createMockProvider(p, io.readText)))(a.mockProvider);
    } catch (e) {
      return usageError(io, `invalid mock provider: ${e instanceof Error ? e.message : String(e)}`);
    }
  } else if (a.live) {
    const model = io.env.REPAIR_MODEL || DEFAULT_MODEL;
    // Validated first: independent of whether the claude CLI is installed, and before anything is checked or started.
    if (!isValidModelName(model)) {
      return usageError(io, "REPAIR_MODEL is not a plausible model name (letters, digits and . _ : / @ - only; at most 80 characters; must not start with '-')");
    }
    if (!io.checkClaude()) {
      io.error("live provider unavailable: claude CLI not found/authenticated — use --mock-provider for a replayed run");
      return 2;
    }
    providerInfo = { model, live: true };
    invokeProvider = (io.makeLiveProvider ?? ((m) => createClaudeProvider(m)))(model);
  } else {
    return usageError(io, "no provider selected (internal: parseCliArgs should have rejected this)");
  }
  const outDir = a.outDir ?? (a.record ? RECORDINGS_DIR : undefined);
  if (a.record) {
    io.log(`NOTE: --record writes the prompt and the model response (built-in synthetic samples only) into ${outDir}; review those files before committing them.`);
  }
  let lastPath = "";
  const deps: RepairDeps = {
    providerInfo,
    secretValues: secretValuesFromEnv(io.env),
    invokeProvider,
    now: io.now,
    isCancelled: io.isCancelled,
    writeFile: (p, t) => {
      lastPath = p;
      io.writeFile(p, t);
    },
  };
  if (io.signal) deps.signal = io.signal;
  const options: RepairOptions = { layout: a.layout, record: a.record };
  if (a.maxAttempts !== undefined) options.maxAttempts = a.maxAttempts;
  if (initialResponseText !== undefined) options.initialResponseText = initialResponseText;
  if (outDir !== undefined) options.outDir = outDir;
  let outcome: RepairOutcome;
  try {
    outcome = await runRepair(options, deps);
  } catch (e) {
    if (lastPath !== "") {
      io.error(`error: failed writing ${lastPath}: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
    if (e instanceof RepairError || e instanceof SyntheticDataError) {
      io.error(`error: ${e.message}`);
      return 2;
    }
    if (e instanceof Error && e.message.startsWith("initial draft does not parse")) {
      io.error(`error: ${e.message}`);
      return 2;
    }
    throw e;
  }
  io.log(outcome.summaryText);
  if (outcome.finalStatus === "nothing-to-repair") return 0;
  io.log(
    providerInfo.live
      ? `Live provider run (model ${providerInfo.model}).`
      : "Replayed run: mock/replayed provider; no live AI call was made.",
  );
  if (outDir !== undefined) io.log(`Output written to ${outDir}/ (session${a.record ? " and attempt recordings" : " only"}).`);
  else io.log("No files written (use --record or --out-dir).");
  if (outcome.finalStatus === "gate-passed") {
    io.log(
      outcome.changeWarningCount > 0
        ? `RESULT: gate passed WITH ${outcome.changeWarningCount} CHANGE WARNING(S). Read the warnings above before approving: the repair may accept more input than the draft it replaces. The rule is a validated DRAFT AWAITING HUMAN APPROVAL. Nothing was approved or activated.`
        : "RESULT: gate passed. No change warnings were raised (that does not mean the change is safe: read the change list above). The rule is a validated DRAFT AWAITING HUMAN APPROVAL. Nothing was approved or activated.",
    );
    return 0;
  }
  io.log(`RESULT: ${outcome.finalStatus}. No repaired rule is available.`);
  return 1;
}
/**
 * Signal policy. First signal: cooperative cancel (set the flag, abort the in-flight provider call; the session
 * is then written as `cancelled`). Second signal: force exit 130 so a stuck process can always be killed.
 */
export function makeSignalHandler(controller: AbortController, exit: (code: number) => void): { onSignal(): void; isCancelled(): boolean } {
  let cancelled = false;
  return {
    onSignal: () => {
      if (cancelled) return exit(130);
      cancelled = true;
      controller.abort();
    },
    isCancelled: () => cancelled,
  };
}
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const sig = makeSignalHandler(controller, (c) => process.exit(c));
  process.on("SIGINT", sig.onSignal);
  process.on("SIGTERM", sig.onSignal);
  runCli(process.argv.slice(2), defaultCliIo(sig.isCancelled, controller.signal)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      process.exit(1);
    },
  );
}
