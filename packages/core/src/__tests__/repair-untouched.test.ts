/**
 * N3 untouched-files guard (Kiro, spec ai-repair-loop task 6.3; Req 13.1-13.3).
 *
 * BASE_COMMIT = e82ab03, the commit at which this feature's spec was committed;
 * no production code of the feature existed before it. None of the protected
 * core files may differ from it.
 *
 * A SKIPPED GUARD IS NOT A PASS. If `git` is unavailable or BASE_COMMIT is not
 * reachable (e.g. a shallow clone such as actions/checkout@v4 at depth 1), the
 * git-backed test is skipped with a loud console.warn. The authoritative check
 * is the Checkpoint A command, which must print nothing:
 *   git diff --stat e82ab03 -- packages/core/src/engine.ts \
 *     packages/core/src/validation-gate.ts packages/core/src/rule-lifecycle.ts \
 *     packages/core/src/rule-proposal.ts packages/core/src/onboarding-prompt.ts \
 *     packages/core/src/rule-hash.ts packages/core/src/expression-runner.ts \
 *     packages/core/src/types.ts
 * (types.ts is included because repair types live in repair-session.ts.)
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DRAFT_PROMPT_VERSION } from "../onboarding-prompt.js";

export const BASE_COMMIT = "e82ab03";
export const PROTECTED_FILES: readonly string[] = [
  "packages/core/src/engine.ts",
  "packages/core/src/validation-gate.ts",
  "packages/core/src/rule-lifecycle.ts",
  "packages/core/src/rule-proposal.ts",
  "packages/core/src/onboarding-prompt.ts",
  "packages/core/src/rule-hash.ts",
  "packages/core/src/expression-runner.ts",
  "packages/core/src/types.ts",
];

/** Pure: which protected files appear in a list of changed file names. */
export function violations(changed: readonly string[], protectedFiles: readonly string[] = PROTECTED_FILES): string[] {
  const set = new Set(protectedFiles);
  return changed.map((l) => l.trim().replace(/\\/g, "/")).filter((l) => set.has(l));
}

const here = dirname(fileURLToPath(import.meta.url));
function git(args: string[], cwd: string = here): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function repoRoot(): string | null {
  try {
    return resolve(git(["rev-parse", "--show-toplevel"]).trim());
  } catch {
    return null;
  }
}
function baseReachable(): boolean {
  try {
    git(["rev-parse", "--verify", `${BASE_COMMIT}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

describe("guard logic (pure; runs even when git is skipped)", () => {
  it("flags every protected file and nothing else", () => {
    for (const f of PROTECTED_FILES) expect(violations(["README.md", f])).toEqual([f]);
    expect(violations(["packages/core/src/repair-session.ts", "packages/core/src/index.ts", "packages/core/src/__tests__/engine.test.ts"])).toEqual([]);
    expect(violations([])).toEqual([]);
  });
  it("tolerates whitespace and backslash separators", () => {
    expect(violations([" packages\\core\\src\\engine.ts\n"])).toEqual(["packages/core/src/engine.ts"]);
  });
  it("protects types.ts and the files named by the spec", () => {
    for (const n of ["engine", "validation-gate", "rule-lifecycle", "rule-proposal", "onboarding-prompt", "types"]) {
      expect(PROTECTED_FILES).toContain(`packages/core/src/${n}.ts`);
    }
  });
});

describe("DRAFT_PROMPT_VERSION", () => {
  it("is unchanged", () => {
    expect(DRAFT_PROMPT_VERSION).toBe("draft-prompt/v1");
  });
});

const root = repoRoot();
const canRun = root !== null && baseReachable();
if (!canRun) {
  console.warn(
    `[repair-untouched] WARNING: git unavailable or base commit ${BASE_COMMIT} not reachable (shallow clone?). ` +
      `The N3 untouched-files guard is SKIPPED, which is NOT a pass. Run: git diff --stat ${BASE_COMMIT} -- ${PROTECTED_FILES.join(" ")} (must be empty).`,
  );
}

describe("N3: protected core files are unchanged since the base commit", () => {
  it.skipIf(!canRun)(`git diff --name-only ${BASE_COMMIT} lists none of the protected files`, () => {
    // Pathspecs are repo-root-relative, so run from the root.
    const out = git(["diff", "--name-only", BASE_COMMIT, "--", ...PROTECTED_FILES], root!);
    expect(violations(out.split("\n").filter(Boolean))).toEqual([]);
  });
});
