/** The figures shown in the UI must be exactly those in docs/EVALUATION.md. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PUBLISHED_EVALUATION as P } from "../eval/published.js";

const md = readFileSync(new URL("../../../../../docs/EVALUATION.md", import.meta.url), "utf8");
const num = (s: string) => Number(s.replace(/[^0-9]/g, ""));

describe("published evaluation numbers", () => {
  it("match the All unsafe row", () => {
    const row = /\| \*\*All unsafe\*\* \| \*\*([\d,]+)\*\* \| \*\*([\d,]+)\*\* \| \| \| \*\*([\d,]+) \(/.exec(md);
    expect(row).not.toBeNull();
    expect([num(row![1]!), num(row![2]!), num(row![3]!)]).toEqual([P.unsafeGenerated, P.unsafeAccepted, P.searchSucceeded]);
  });
  it("match the All benign row", () => {
    const row = /\| \*\*All benign\*\* \| \*\*([\d,]+)\*\* \| \*\*([\d,]+) \(/.exec(md);
    expect(row).not.toBeNull();
    expect([num(row![1]!), num(row![2]!)]).toEqual([P.benignGenerated, P.benignAccepted]);
  });
});
