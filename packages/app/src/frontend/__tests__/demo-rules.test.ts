/**
 * examples/demo-rules.json is what the print listener loads by default. It must
 * be exactly the app's seeded rules (same recordings, same gate, same seed
 * approval). Run with UPDATE_DEMO_RULES=1 to regenerate it.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { verifyIntegrity } from "@spoolgeist/core";
import { exportRules, seedState } from "../state.js";
import { DEMO_REPORTS } from "../demo/samples.js";
import { mkdirSync } from "node:fs";

const file = new URL("../../../../../examples/demo-rules.json", import.meta.url);

describe("examples/demo-rules.json", () => {
  const expected = JSON.stringify(exportRules(seedState(), "2026-11-28T00:00:00.000Z"), null, 2) + "\n";
  it("matches the app's seeded rules", () => {
    if (process.env.UPDATE_DEMO_RULES === "1" || !existsSync(file)) writeFileSync(file, expected);
    expect(readFileSync(file, "utf8")).toBe(expected);
  });
  it("contains only active rules that still verify", () => {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    for (const r of parsed.records) expect(verifyIntegrity(r, "2026-12-01T00:00:00.000Z").status).toBe("active");
  });
});

describe("examples/printouts/*.txt", () => {
  it("are the synthetic demo printouts, byte for byte (CRLF-free, newline-terminated)", () => {
    const dir = new URL("../../../../../examples/printouts/", import.meta.url);
    mkdirSync(dir, { recursive: true });
    for (const d of DEMO_REPORTS) {
      const f = new URL(`${d.id}.txt`, dir);
      const text = d.lines.join("\n") + "\n";
      if (process.env.UPDATE_DEMO_RULES === "1" || !existsSync(f)) writeFileSync(f, text);
      expect(readFileSync(f, "utf8")).toBe(text);
    }
  });
});
