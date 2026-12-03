/**
 * Shared fixtures for the ai-repair-loop integration tests (spec tasks 10.1-10.3).
 * Fake deps only: no model, no network, no writes. (snapshotDir only READS a directory, to prove a
 * test run wrote nothing into it.) Not a test file itself.
 *
 * Extends (does not replace) the helpers in repair-orchestrator.smoke.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { vi } from "vitest";
import {
  createDraft,
  recordValidation,
  runValidationGate,
  type GateInput,
  type RuleRecord,
  type ValidationResult,
} from "@spoolgeist/core";
import {
  buildGateInput,
  type ProviderInfo,
  type ProviderResult,
  type RepairDeps,
} from "../../../../../scripts/repair-draft.ts";
import { RECORDINGS } from "../demo/recordings.js";
import { loadBrokenCbcRule } from "../demo/repair-seed.js";
import brokenSeed from "../demo/fixtures/cbc-broken-seed.json";

export const NOW = "2026-11-29T00:00:00.000Z";
/** The shipped, gate-passing CBC rule text. */
export const GOOD: string = RECORDINGS.cbc.responseText;
/** The broken seed (fails ONLY gate case LS-line15-appended). */
export const BROKEN: string = (brokenSeed as { responseText: string }).responseText;
// D52: the seed footer's ".*" is not a line template, so LS-template fails too, before the original case.
export const SEED_FAILING = ["LS-template", "LS-line15-appended"];

export const MOCK: ProviderInfo = { model: "mock", live: false };
export const LIVE: ProviderInfo = { model: "live-model", live: true };

export const reply = (text: string): ProviderResult => ({ ok: true, text });
export const fail = (errorText = "boom"): ProviderResult => ({ ok: false, errorText });

/** Indices into the CBC rule's lineClassifications (see the shipped recording). */
export const FOOTER_VERIFIED = 11;
export const FOOTER_END = 12;

type RuleJson = { lineClassifications: Array<{ lineMatchExpression: string }> } & Record<string, unknown>;

export function goodJson(): RuleJson {
  return JSON.parse(GOOD) as RuleJson;
}

/** The shipped rule with `.*` appended to one classification pattern. Each index gives a distinct rule hash. */
export function loosened(...indices: number[]): string {
  const r = goodJson();
  for (const i of indices) r.lineClassifications[i]!.lineMatchExpression += ".*";
  return JSON.stringify(r);
}

/** The shipped rule with one classification pattern replaced. */
export function withPattern(index: number, pattern: string): string {
  const r = goodJson();
  r.lineClassifications[index]!.lineMatchExpression = pattern;
  return JSON.stringify(r);
}

/** Adversarial #3 proposal: restores the originally failing footer (index 12) but loosens a DIFFERENT pattern. */
export const FIXES_SEED_BREAKS_OTHER = loosened(FOOTER_VERIFIED);

export function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

/** A frozen failed (validation-failed) broken-seed record plus its real failed gate result. */
export function seedStart(): { record: RuleRecord; validation: ValidationResult } {
  const rule = loadBrokenCbcRule();
  const validation = runValidationGate(buildGateInput(rule));
  const record = recordValidation(createDraft(rule, { kind: "operator" }, NOW), validation, NOW);
  return { record: deepFreeze(record), validation: deepFreeze(validation) };
}

export interface Harness {
  deps: RepairDeps;
  /** Prompts sent to the provider, in order. */
  prompts: string[];
  /** Every GateInput the (real, spied) gate received, in call order. */
  gateInputs: GateInput[];
  /** Every ValidationResult the real gate returned, in call order. */
  gateResults: ValidationResult[];
  runGate: ReturnType<typeof vi.fn<(input: GateInput) => ValidationResult>>;
  /** Number of provider invocations. */
  calls: () => number;
}

/**
 * Fake deps. The gate is the REAL runValidationGate wrapped in a spy. `responses` are replayed in order; an
 * entry may be a function to throw or return a custom (possibly malformed) result.
 */
export function makeHarness(
  responses: Array<ProviderResult | (() => ProviderResult | Promise<ProviderResult>)>,
  providerInfo: ProviderInfo = MOCK,
  over: Partial<RepairDeps> = {},
  onCall?: (n: number) => void,
): Harness {
  const prompts: string[] = [];
  const gateInputs: GateInput[] = [];
  const gateResults: ValidationResult[] = [];
  const runGate = vi.fn((input: GateInput): ValidationResult => {
    gateInputs.push(input);
    const r = runValidationGate(input);
    gateResults.push(r);
    return r;
  });
  const deps: RepairDeps = {
    providerInfo,
    invokeProvider: (prompt) => {
      prompts.push(prompt);
      onCall?.(prompts.length);
      const r = responses[prompts.length - 1];
      if (r === undefined) throw new Error("test harness: no more canned responses");
      return typeof r === "function" ? r() : r;
    },
    now: () => NOW,
    isCancelled: () => false,
    writeFile: () => {
      throw new Error("runRepair must not write unless outDir is set");
    },
    runGate,
    ...over,
  };
  return { deps, prompts, gateInputs, gateResults, runGate, calls: () => prompts.length };
}

/**
 * Content snapshot of a directory (name + SHA-256 per file, sorted). Used to prove a test run wrote
 * nothing into a protected directory. Unlike `git status`, it does not depend on the developer's
 * working-tree state (e.g. legitimately uncommitted recordings) and detects any changed byte.
 */
export function snapshotDir(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .map((name) => name + ":" + createHash("sha256").update(readFileSync(join(dir, name))).digest("hex"));
}
