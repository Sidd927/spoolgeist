/**
 * N3 guard: the safety-critical core files are unchanged unless someone changes them DELIBERATELY.
 *
 * It compares each file's SHA-256 (CRLF normalised to LF) with packages/core/protected-files.json. It uses
 * no git and no network and has no skip path, so it runs identically in a depth-1 CI checkout. An earlier
 * version diffed against a base commit and skipped when the commit was unreachable; a skipped guard is not
 * a pass, so it was replaced.
 *
 * To change a protected file on purpose: edit it, run `node scripts/pin-protected-files.mjs`, add an entry to
 * the manifest's `history`, and record the decision in docs/DECISIONS.md, all in the same commit.
 * Limit: someone who edits a file AND re-pins it defeats the guard, but that shows up in review as a manifest diff.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { DRAFT_PROMPT_VERSION } from "../onboarding-prompt.js";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const EXPECTED_FILES = [
  "packages/core/src/decimal.ts",
  "packages/core/src/engine.ts",
  "packages/core/src/expression-runner.ts",
  "packages/core/src/ingest.ts",
  "packages/core/src/line-template.ts", // added 4 Dec 2026 (D52): the grammar the engine executes
  "packages/core/src/onboarding-prompt.ts",
  "packages/core/src/rule-hash.ts",
  "packages/core/src/rule-lifecycle.ts",
  "packages/core/src/rule-proposal.ts",
  "packages/core/src/types.ts",
  "packages/core/src/validation-gate.ts",
];

/** Pure comparison, exported for the guard-logic tests below. Returns the files that differ or are unpinned. */
export function violations(expected: Record<string, string>, actual: Record<string, string>): string[] {
  const bad: string[] = [];
  for (const f of Object.keys(expected).sort()) if (actual[f] !== expected[f]) bad.push(f);
  for (const f of Object.keys(actual).sort()) if (!(f in expected)) bad.push(f);
  return bad;
}
const sha = (rel: string) => createHash("sha256").update(readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n")).digest("hex");
const manifest = JSON.parse(readFileSync(join(ROOT, "packages/core/protected-files.json"), "utf8")) as {
  format: number;
  files: Record<string, string>;
  history: { decision: string; file: string; sha256AtFeatureBase_e82ab03?: string }[];
};

describe("N3: protected core files match the pinned manifest", () => {
  it("every protected file's content hash equals the manifest (no git needed, cannot skip)", () => {
    const actual: Record<string, string> = {};
    for (const f of Object.keys(manifest.files)) actual[f] = sha(f);
    expect(violations(manifest.files, actual), "a protected file changed without re-pinning: see the header of this test").toEqual([]);
  });
  it("the manifest lists exactly the expected protected files (it cannot be quietly shortened)", () => {
    expect(Object.keys(manifest.files).sort()).toEqual([...EXPECTED_FILES].sort());
    expect(manifest.format).toBe(1);
  });
  it("every hash is a 64-char hex SHA-256", () => {
    for (const h of Object.values(manifest.files)) expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
  it("any deliberate change to a protected file is recorded in the manifest history", () => {
    // validation-gate.ts was changed on purpose (D25); its history entry keeps the base hash for audit.
    const entry = manifest.history.find((h) => h.file === "packages/core/src/validation-gate.ts");
    expect(entry?.decision).toBe("D25");
    expect(entry?.sha256AtFeatureBase_e82ab03).toMatch(/^[0-9a-f]{64}$/);
    expect(entry?.sha256AtFeatureBase_e82ab03).not.toBe(manifest.files["packages/core/src/validation-gate.ts"]);
  });
  it("the draft prompt version is unchanged (recordings pin its hash)", () => {
    expect(DRAFT_PROMPT_VERSION).toBe("draft-prompt/v1");
  });
});

describe("guard logic (pure)", () => {
  it("passes identical maps", () => expect(violations({ a: "1", b: "2" }, { a: "1", b: "2" })).toEqual([]));
  it("flags a changed file", () => expect(violations({ a: "1", b: "2" }, { a: "1", b: "X" })).toEqual(["b"]));
  it("flags a file present in the manifest but missing on disk", () => expect(violations({ a: "1", b: "2" }, { a: "1" })).toEqual(["b"]));
  it("flags a file on disk that is not pinned", () => expect(violations({ a: "1" }, { a: "1", c: "9" })).toEqual(["c"]));
});
