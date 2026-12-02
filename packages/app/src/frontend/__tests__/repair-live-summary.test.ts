/**
 * Pins that the approver WOULD have been warned about the real live repair finding:
 * the live model rewrote the hgb/wbc/plt/hct value patterns to the looser [0-9.]+.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseRuleProposal, renderRuleChange, summarizeRuleChange, CHANGE_FOOTER } from "@spoolgeist/core";
import { loadBrokenCbcRule } from "../demo/repair-seed.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";

const REC = fileURLToPath(new URL("../demo/recordings/cbc-repair1.json", import.meta.url));

describe("live repair artifact: change summary warns about value-pattern broadening", () => {
  const rec = JSON.parse(readFileSync(REC, "utf8")) as { responseText: string; via: string };
  const repaired = parseRuleProposal(rec.responseText).rule!;
  const seed = loadBrokenCbcRule();
  const summary = summarizeRuleChange(seed, repaired, LAYOUT_SAMPLES.cbc.lines);
  const broadened = summary.warnings.filter((w) => w.code === "value-pattern-broadened");

  it("is the real live artifact and parses", () => {
    expect(rec.via).toBe("live provider");
    expect(repaired).toBeTruthy();
  });
  it("warns for classification indices 7, 8, 9, 10 (hgb, wbc, plt, hct)", () => {
    expect(broadened.map((w) => w.index)).toEqual([7, 8, 9, 10]);
    for (const w of broadened) {
      expect(w.message).toContain('"1.2.3"');
      expect(w.message).toContain('".."');
    }
  });
  it("renders the warnings and ends with the unchanged footer", () => {
    const text = renderRuleChange(summary);
    for (const w of broadened) expect(text).toContain(w.message);
    expect(text.endsWith(CHANGE_FOOTER)).toBe(true);
  });
});
