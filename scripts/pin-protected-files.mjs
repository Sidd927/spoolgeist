/**
 * Pins the content hash of every safety-critical core file in packages/core/protected-files.json.
 *
 * Usage:  node scripts/pin-protected-files.mjs
 *
 * WHEN TO RUN IT: only after a DELIBERATE change to one of these files, in the same commit as the change,
 * together with a recorded decision in docs/DECISIONS.md (add the entry to the manifest's `history` too).
 * The guard test (packages/core/src/__tests__/repair-untouched.test.ts) fails on any other change, so an
 * accidental edit to the engine, gate, lifecycle, parser, prompt, hash, expression runner, decimal or ingest
 * code cannot pass CI. It needs no git history, so it runs identically in a depth-1 CI checkout.
 * Hashes are over the file content with CRLF normalised to LF.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const PROTECTED_FILES = [
  "packages/core/src/decimal.ts",
  "packages/core/src/engine.ts",
  "packages/core/src/expression-runner.ts",
  "packages/core/src/ingest.ts",
  "packages/core/src/line-template.ts",
  "packages/core/src/onboarding-prompt.ts",
  "packages/core/src/rule-hash.ts",
  "packages/core/src/rule-lifecycle.ts",
  "packages/core/src/rule-proposal.ts",
  "packages/core/src/types.ts",
  "packages/core/src/validation-gate.ts",
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST_PATH = path.join(root, "packages/core/protected-files.json");

export function hashFile(relPath) {
  const text = readFileSync(path.join(root, relPath), "utf8").replace(/\r\n/g, "\n");
  return createHash("sha256").update(text).digest("hex");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const previous = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) : {};
  const files = {};
  for (const f of PROTECTED_FILES) files[f] = hashFile(f);
  const manifest = {
    format: 1,
    algorithm: "sha256 over file content, CRLF normalised to LF",
    note: "Pinned by scripts/pin-protected-files.mjs. A change to any listed file fails packages/core/src/__tests__/repair-untouched.test.ts. Re-pin only for a deliberate change, in the same commit, with a decision recorded in docs/DECISIONS.md and an entry in `history`.",
    history: previous.history ?? [],
    files,
  };
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
  console.log("pinned " + PROTECTED_FILES.length + " files to " + path.relative(root, MANIFEST_PATH));
}
