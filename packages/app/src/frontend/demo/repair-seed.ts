/**
 * Broken-seed fixture for the AI repair loop (Kiro, spec: ai-repair-loop task 8).
 *
 * The fixture (fixtures/cbc-broken-seed.json) is a HAND-LOOSENED SYNTHETIC
 * FIXTURE: the shipped CBC recording with the existing `loosenOnePattern`
 * operator edit applied. It is NOT an AI response and carries no prompt or
 * model. It lives outside demo/recordings/ so nothing that iterates the
 * recordings (RECORDINGS, the prompt-hash test) can pick it up.
 *
 * `buildGateInput` builds exactly the GateInput the app uses (state.ts):
 * the layout's sample lines, the other layouts' samples, a fixed `ranAt`.
 * Nothing here weakens or alters the gate.
 */
import { parseRuleProposal, type ExtractionRule, type GateInput } from "@spoolgeist/core";
import fixture from "./fixtures/cbc-broken-seed.json";
import { LAYOUT_SAMPLES } from "./samples.js";
import { otherSamples } from "../state.js";

export const SEED_RAN_AT = "2026-11-28T00:00:00.000Z";

export interface BrokenSeedFixture {
  fixtureKind: "hand-loosened-synthetic-fixture";
  layoutId: "cbc";
  aiModel: string;
  via: string;
  looseningIndex: number;
  before: string;
  after: string;
  capturedAt: string;
  responseText: string;
}

export const BROKEN_CBC_SEED: BrokenSeedFixture = fixture as BrokenSeedFixture;

/** Parses the fixture with the untrusted-proposal parser; throws if it does not parse. */
export function loadBrokenCbcRule(): ExtractionRule {
  const parsed = parseRuleProposal(BROKEN_CBC_SEED.responseText);
  if (!parsed.rule) throw new Error("broken seed fixture does not parse: " + parsed.errors.join("; "));
  return parsed.rule;
}

/** The same gate input the app builds for a layout (state.ts seedState / runGate). */
export function buildGateInput(rule: ExtractionRule, ranAt: string = SEED_RAN_AT): GateInput {
  const id = rule.layoutId as keyof typeof LAYOUT_SAMPLES;
  return { rule, sampleLines: LAYOUT_SAMPLES[id].lines, otherLayoutSamples: otherSamples(id), ranAt };
}
