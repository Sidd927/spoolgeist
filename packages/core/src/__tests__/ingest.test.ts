/** Ingestion normalisation (G2): only changes that cannot alter meaning, each reported. */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { normalizePrintout, describeIngest } from "../ingest.js";
import { processReport } from "../engine.js";
import { CBC_LINES, activeRecord, report } from "./fixtures.js";

const run = (text: string) => processReport(report(normalizePrintout(text).lines), activeRecord());

describe("normalizePrintout", () => {
  it("accepts a CRLF, right-padded print stream that the strict engine refused raw", () => {
    const stream = CBC_LINES.map((l) => l.padEnd(80, " ")).join("\r\n") + "\r\n";
    expect(processReport(report(stream.split("\n")), activeRecord()).state).toBe("refusal");
    const n = normalizePrintout(stream);
    expect(n.lines).toEqual(CBC_LINES);
    expect(n.notes).toMatchObject({ crLineEndings: CBC_LINES.length, trailingWhitespaceLines: CBC_LINES.length, finalNewline: true });
    expect(run(stream).state).toBe("accepted");
    expect(describeIngest(n.notes)).toMatch(/line endings converted; trailing spaces removed from 10 lines/);
  });

  it("removes page-eject form feeds at the start of a line only", () => {
    const n = normalizePrintout("\f" + CBC_LINES.join("\n"));
    expect(n.lines).toEqual(CBC_LINES);
    expect(n.notes.pageEjects).toBe(1);
    expect(run(CBC_LINES.map((l, i) => (i === 5 ? l.replace("13.5", "13.5\f") : l)).join("\n")).state).toBe("refusal");
  });

  it("never touches content inside a line: tabs, NUL, control characters and look-alikes still refuse", () => {
    for (const bad of ["HGB\t13.5 g/dL 12.0-17.5", "HGB        13.5\u0000     g/dL       12.0-17.5", "HGB        13.5      g/dL\u0007       12.0-17.5", "HGB        １３.５      g/dL       12.0-17.5"]) {
      const lines = CBC_LINES.map((l, i) => (i === 5 ? bad : l));
      expect(run(lines.join("\n")).state).toBe("refusal");
    }
  });

  it("text appended after padding is still refused (padding is only removed at the very end)", () => {
    expect(run(CBC_LINES.map((l, i) => (i === 5 ? l + "      HIV REACTIVE   " : l)).join("\r\n")).state).toBe("refusal");
  });

  it("is idempotent and only ever removes whitespace, CR or leading form feeds", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("a", "B", "1", " ", "\t", "\r", "\n", "\f", ".", "\u0000"), maxLength: 120 }), (s) => {
        const once = normalizePrintout(s);
        // Lines are written back as a terminated text; "a\nb" without a final newline would be ambiguous about a trailing blank line.
        const twice = normalizePrintout(once.lines.join("\n") + "\n");
        expect(twice.lines).toEqual(once.lines);
        const strip = (x: string) => x.replace(/[\s\f\r\n]/g, "");
        expect(strip(once.lines.join(""))).toBe(strip(s));
      }),
      { numRuns: 500 },
    );
  });
});
