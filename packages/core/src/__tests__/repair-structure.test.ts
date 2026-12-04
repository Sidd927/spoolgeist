/**
 * Structural purity of the repair modules (Kiro, spec ai-repair-loop task 6.2).
 * Requirements: 6.2, 9.3, 11.1, 11.3, 11.4.
 * Comments and string literals are stripped (shared stripper from the testkit)
 * before matching. The compile-time literal-`0` check is enforced by
 * ../zero-ai-type-assertion.ts under `npm run typecheck`; vitest itself does
 * not type-check, so the assertion below is an additional, in-file check that
 * is only enforced when this file is compiled with tsconfig.test.json.
 */
import { describe, it, expect, expectTypeOf } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProcessingResult } from "../types.js";
import { stripCommentsAndStrings } from "./repair-session.testkit.js";

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["repair-feedback.ts", "repair-prompt.ts", "repair-session.ts", "repair-change.ts"] as const;
const code = (f: string): string => stripCommentsAndStrings(readFileSync(join(srcDir, f), "utf8"));
const raw = (f: string): string => readFileSync(join(srcDir, f), "utf8");

const NODE_BUILTINS = "fs|path|crypto|child_process|net|http|https|os|url|util|stream|buffer|events|zlib|worker_threads|vm|dns|tls|readline|assert|module|timers|perf_hooks|process";
const FORBIDDEN: Array<[string, RegExp]> = [
  ["process.", /\bprocess\s*\./],
  ["Date.now", /\bDate\s*\.\s*now\b/],
  ["performance.now", /\bperformance\s*\.\s*now\b/],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["new Date(", /\bnew\s+Date\s*\(/],
];
// Import specifiers are strings, so read them from the raw source.
const importSpecifiers = (f: string): string[] =>
  [...raw(f).matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]!)
    .concat([...raw(f).matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => (m[1] ?? m[2])!));
const isNodeSpecifier = (s: string): boolean =>
  s.startsWith("node:") || new RegExp(`^(${NODE_BUILTINS})(/.*)?$`).test(s);

describe("repair modules are pure (no Node APIs, clock, or randomness)", () => {
  for (const f of FILES) {
    it(`${f}: no node: or bare Node builtin imports`, () => {
      const specs = importSpecifiers(f);
      expect(specs.length).toBeGreaterThan(0); // the extractor is actually seeing imports
      for (const s of specs) expect(isNodeSpecifier(s), `${f} imports ${s}`).toBe(false);
    });
    it(`${f}: no process./Date.now/performance.now/Math.random/new Date(`, () => {
      const c = code(f);
      for (const [name, re] of FORBIDDEN) expect(c, `${f} uses ${name}`).not.toMatch(re);
    });
  }
  it("the specifier and forbidden-use detectors catch violations", () => {
    expect(isNodeSpecifier("node:fs")).toBe(true);
    expect(isNodeSpecifier("crypto")).toBe(true);
    expect(isNodeSpecifier("fs/promises")).toBe(true);
    expect(isNodeSpecifier("./rule-hash.js")).toBe(false);
    const c = stripCommentsAndStrings("const t = Date.now(); const r = Math.random(); new Date(); process.env; performance.now();");
    for (const [, re] of FORBIDDEN) expect(c).toMatch(re);
  });
  it("repair-session.ts has no approve import or call", () => {
    const c = code("repair-session.ts");
    expect(c).not.toMatch(/\bapprove\s*\(/);
    expect(c).not.toMatch(/\bimport\b[^;]*\bapprove\b/);
    expect(importSpecifiers("repair-session.ts").some((s) => /rule-lifecycle/.test(s))).toBe(false);
  });
});

describe("zero-AI literal type", () => {
  it("ProcessingResult.aiCallCount is exactly the literal 0 (compile-time; see zero-ai-type-assertion.ts)", () => {
    expectTypeOf<ProcessingResult["aiCallCount"]>().toEqualTypeOf<0>();
    // Assignment check: a plain number must not be assignable.
    const bad = 1 as number;
    // @ts-expect-error widening aiCallCount to number must not compile
    const x: ProcessingResult["aiCallCount"] = bad;
    expect(x).toBe(1);
  });
});
