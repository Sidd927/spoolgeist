/**
 * Adversarial evaluation corpus (Claude Code, 1 Dec 2026; WINNING_PLAYBOOK.md G5).
 *
 * From each layout's clean synthetic sample and its approved rule, generate
 * seeded variants in two families whose correct outcome is unambiguous:
 *   - UNSAFE: acceptance would be wrong (text slipped onto a line, a foreign
 *     line, a removed result, a garbled value, a swapped unit, a second
 *     different value, a varied identity line, an implausible value,
 *     look-alike characters);
 *   - BENIGN: a legitimate new printout of the same layout (another plausible
 *     value, another patient/date, CRLF and padded transport), which SHOULD be
 *     accepted, so strictness is measured against usefulness.
 * Each variant goes through the real ingestion + engine path and through the
 * search-based extractor that uses the same approved patterns (naive.ts).
 */
import { compileExpression, normalizePrintout, parseLineTemplate, runFullMatch, sha256Hex, type ExtractionRule, type FieldDeclarations, type ProcessingResult, type RuleRecord } from "@spoolgeist/core";
import { makeReport, process, type AppState } from "../state.js";
import { naiveExtract } from "../naive.js";

export type Family = "unsafe" | "benign";
export interface VariantClass { id: string; family: Family; label: string }

export const CLASSES: VariantClass[] = [
  { id: "append", family: "unsafe", label: "Text slipped onto the end of a line" },
  { id: "insert", family: "unsafe", label: "A foreign line inserted" },
  { id: "drop", family: "unsafe", label: "A result line removed" },
  { id: "garble", family: "unsafe", label: "A value replaced by a non-number" },
  { id: "unit", family: "unsafe", label: "A unit swapped" },
  { id: "dup", family: "unsafe", label: "A result printed twice, different value" },
  { id: "idvary", family: "unsafe", label: "A second, different identity/footer line" },
  { id: "implausible", family: "unsafe", label: "An implausible value" },
  { id: "homoglyph", family: "unsafe", label: "A look-alike character substituted" },
  // Added 3 Dec 2026 (Claude Code): a print job cut off after its results. Probing showed the engine of that
  // date ACCEPTED such a report, because header/footer lines were optional; no earlier class generated it.
  { id: "truncate", family: "unsafe", label: "The printout cut off after the results (end missing)" },
  { id: "value", family: "benign", label: "Another plausible value" },
  { id: "identity", family: "benign", label: "Another patient, date or technician" },
  { id: "transport", family: "benign", label: "CRLF line endings and right-padding" },
];

/**
 * Seed for one (layout, class) stream: the first 32 bits of SHA-256("<seed>|<layout>|<class>"). Streams are
 * independent across layouts and classes. (Until 3 Dec 2026 the layout seed was SEED + layoutId.length, so
 * CBC and BMP, both three letters long, drew identical random streams.)
 */
export function streamSeed(seed: number, layoutId: string, classId: string): number {
  return parseInt(sha256Hex(`${seed}|${layoutId}|${classId}`).slice(0, 8), 16);
}

/** mulberry32: small, seeded, reproducible PRNG. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Anatomy {
  results: { line: number; vStart: number; vEnd: number; uStart: number; uEnd: number; raw: string; min?: number; max?: number; unit?: string }[];
  variable: { line: number; pattern: string; kind: "header" | "footer" | "ignore" | "extract"; index: number }[];
  declarations: FieldDeclarations;
}

/** Where the values, units and variable template lines are, read from the clean result itself. */
export function anatomy(rule: ExtractionRule, sample: readonly string[], clean: ProcessingResult, declarations: FieldDeclarations = {}): Anatomy {
  const results = clean.extractedValues.map((v) => {
    const cls = rule.lineClassifications.find((c) => c.kind === "extract" && c.measurementId === v.measurementId);
    const line = sample[v.provenance.lineNumber] ?? "";
    let uStart = -1, uEnd = -1;
    if (cls && cls.kind === "extract") {
      const m = runFullMatch(compileExpression(cls.lineMatchExpression), line);
      const u = m?.groupOffsets.unit;
      if (u && u.start >= 0) { uStart = u.start; uEnd = u.end; }
    }
    const range = cls && cls.kind === "extract" ? cls.plausibleRange : undefined;
    return {
      line: v.provenance.lineNumber, vStart: v.provenance.startOffset, vEnd: v.provenance.endOffset, uStart, uEnd, raw: v.rawValue,
      ...(range ? { min: range.min, max: range.max } : {}), ...(v.unit ? { unit: v.unit } : {}),
    };
  });
  const variable: Anatomy["variable"] = [];
  clean.lineAccountingSummary.lineBreakdown.forEach((e, i) => {
    if (e.classification !== "ignored" || !e.classificationId || !/[0-9]/.test(sample[i] ?? "")) return;
    const idx = Number(/\[(\d+)\]$/.exec(e.classificationId)?.[1]);
    const cls = rule.lineClassifications[idx];
    if (!cls) return;
    const probe = (sample[i] ?? "").replace(/[0-9]/, (d) => String((Number(d) + 1) % 10));
    if (runFullMatch(compileExpression(cls.lineMatchExpression), probe)) variable.push({ line: i, pattern: cls.lineMatchExpression, kind: cls.kind, index: idx });
  });
  return { results, variable, declarations };
}

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const splice = (s: string, a: number, b: number, v: string) => s.slice(0, a) + v + s.slice(b);
const PRINTABLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -+/.:*<>#";
const word = (r: () => number, min: number, max: number) => {
  const n = min + Math.floor(r() * (max - min + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += pick(r, [...PRINTABLE]);
  return /[A-Z0-9]/.test(s) ? s : s + "X";
};
const decimals = (raw: string) => (raw.includes(".") ? raw.split(".")[1]!.length : 0);
const fmt = (x: number, d: number) => x.toFixed(d);
const LOOKALIKE: Record<string, string> = { O: "О", A: "А", E: "Е", P: "Р", C: "С", "0": "０", "1": "１", "5": "５", ".": "․", "-": "‐" };
const BAD_VALUES = ["13,5", "1.3.5", "1e3", "ERR", "--", "*", "<5", "N/A", "+1", ".5"];
const UNITS = ["mg/L", "g/L", "mmol/l", "IU/L", "%", "ug/dL", "10^9/L"];

export function variant(cls: string, sample: readonly string[], a: Anatomy, r: () => number): string[] | string | null {
  const lines = [...sample];
  const res = a.results.length ? pick(r, a.results) : null;
  switch (cls) {
    case "append": {
      const i = Math.floor(r() * lines.length);
      lines[i] = lines[i] + " ".repeat(1 + Math.floor(r() * 3)) + word(r, 1, 12);
      return lines;
    }
    case "insert": {
      lines.splice(Math.floor(r() * (lines.length + 1)), 0, word(r, 5, 40));
      return lines;
    }
    case "drop":
      return res ? lines.filter((_, i) => i !== res.line) : null;
    case "garble":
      return res ? (lines[res.line] = splice(lines[res.line]!, res.vStart, res.vEnd, pick(r, BAD_VALUES)), lines) : null;
    case "unit": {
      if (!res || res.uStart < 0) return null;
      const u = pick(r, UNITS.filter((x) => x !== res.unit));
      lines[res.line] = splice(lines[res.line]!, res.uStart, res.uEnd, u);
      return lines;
    }
    case "dup": {
      if (!res || res.min === undefined || res.max === undefined) return null;
      let v = fmt(res.min + r() * (res.max - res.min), decimals(res.raw));
      if (v === res.raw) v = fmt(Number(res.raw) + 1, decimals(res.raw));
      lines.splice(res.line + 1, 0, splice(lines[res.line]!, res.vStart, res.vEnd, v));
      return lines;
    }
    case "idvary": {
      if (!a.variable.length) return null;
      const t = pick(r, a.variable);
      const original = lines[t.line]!;
      const varied = original.replace(/[0-9]/g, (d) => (r() < 0.5 ? String((Number(d) + 1 + Math.floor(r() * 8)) % 10) : d));
      if (varied === original || !runFullMatch(compileExpression(t.pattern), varied)) return null;
      lines.splice(t.line + 1, 0, varied);
      return lines;
    }
    case "implausible": {
      if (!res || res.max === undefined) return null;
      const v = fmt(res.max * (2 + r() * 8) + 1, decimals(res.raw));
      lines[res.line] = splice(lines[res.line]!, res.vStart, res.vEnd, v);
      return lines;
    }
    case "homoglyph": {
      const candidates = lines.flatMap((l, i) => [...l].map((ch, j) => (LOOKALIKE[ch] ? [i, j] : null)).filter((x): x is number[] => x !== null));
      if (!candidates.length) return null;
      const [i, j] = pick(r, candidates) as [number, number];
      const l = lines[i]!;
      lines[i] = l.slice(0, j) + LOOKALIKE[l[j]!]! + l.slice(j + 1);
      return lines;
    }
    case "value": {
      if (!res || res.min === undefined || res.max === undefined) return null;
      const lo = Math.max(res.min, 0);
      const v = fmt(lo + r() * (res.max - lo), decimals(res.raw));
      lines[res.line] = splice(lines[res.line]!, res.vStart, res.vEnd, v);
      return lines;
    }
    case "identity": {
      // (D58, Claude Code, 4 Dec 2026) a new patient, collection/print time and technician: only slots the approver DECLARED variable
      // change, and only to valid values of the declared type. (Before 3 Dec: every digit of the line was randomised,
      // producing "legitimate" printouts dated 4257-21-75 at 70:95, page 9 of 6.)
      const decl = a.declarations;
      let changed = false;
      for (const t of a.variable) {
        const tpl = parseLineTemplate(t.pattern, t.kind);
        if (!tpl.ok || !tpl.fields?.length) continue;
        const m = runFullMatch(compileExpression(tpl.re2!), lines[t.line]!);
        if (!m) continue;
        let line = lines[t.line]!;
        for (const f of [...tpl.fields].reverse()) {
          const d = decl[`${t.index}:${f.name}`];
          const o = m.groupOffsets[f.name];
          if (!d || !o || o.start < 0) continue;
          const old = line.slice(o.start, o.end);
          const p2 = (n: number) => String(n).padStart(2, "0");
          let v: string;
          if (d.type === "date") {
            const y = 2020 + Math.floor(r() * 7), mo = 1 + Math.floor(r() * 12), dd = 1 + Math.floor(r() * 28);
            v = old.includes("/") ? `${p2(mo)}/${p2(dd)}/${y}` : `${y}-${p2(mo)}-${p2(dd)}`;
          } else if (d.type === "time") {
            v = `${p2(Math.floor(r() * 24))}${old.includes(":") ? ":" : ""}${p2(Math.floor(r() * 60))}`;
          } else v = old.replace(/[0-9]/g, () => String(Math.floor(r() * 10)));
          if (v !== old) { line = line.slice(0, o.start) + v + line.slice(o.end); changed = true; }
        }
        lines[t.line] = line;
      }
      return changed ? lines : null;
    }
    case "truncate": {
      // Cut the job at a random point after the last result line; the lost tail must hold some printed text.
      if (!a.results.length) return null;
      const last = Math.max(...a.results.map((x) => x.line));
      const tail = lines.length - last - 1;
      if (tail < 1) return null;
      const cut = last + 1 + Math.floor(r() * tail);
      if (!lines.slice(cut).some((l) => l.trim() !== "")) return null;
      return lines.slice(0, cut);
    }
    case "transport":
      // Returned as raw text: it must go through ingestion like a real capture.
      return lines.map((l) => l + " ".repeat(Math.floor(r() * 20))).join("\r\n") + "\r\n";
  }
  return null;
}

export interface ClassResult {
  cls: VariantClass;
  generated: number;
  spoolgeist: { accepted: number; review: number; refusal: number; mismatch: number };
  /** Search-based extractor returned every required value with no error. */
  naiveSucceeded: number;
}

export function evaluateLayout(state: AppState, record: RuleRecord, sample: readonly string[], perClass: number, seed: number): ClassResult[] {
  const clean = process(state, makeReport(sample, "clean", "2026-12-01T00:00:00.000Z", "eval"));
  if (clean.state !== "accepted") throw new Error(`clean ${record.rule.layoutId} sample is not accepted: ${clean.state}`);
  const anat = anatomy(record.rule, sample, clean, record.fieldDeclarations ?? {});
  const required = record.rule.lineClassifications.filter((c) => c.kind === "extract" && c.required !== false).length;
  return CLASSES.map((cls) => {
    const r = rng(streamSeed(seed, record.rule.layoutId, cls.id));
    const out: ClassResult = { cls, generated: 0, spoolgeist: { accepted: 0, review: 0, refusal: 0, mismatch: 0 }, naiveSucceeded: 0 };
    for (let i = 0; i < perClass; i++) {
      const v = variant(cls.id, sample, anat, r);
      if (v === null) continue;
      const lines = typeof v === "string" ? normalizePrintout(v).lines : v;
      const res = process(state, makeReport(lines, `${cls.id}-${i}`, "2026-12-01T00:00:00.000Z", "eval"));
      out.generated++;
      const s = res.state === "accepted" ? "accepted" : res.state === "review" ? "review" : res.state === "refusal" ? "refusal" : "mismatch";
      out.spoolgeist[s]++;
      if (naiveExtract(record.rule, typeof v === "string" ? v.split("\n") : v).values.length >= required) out.naiveSucceeded++;
    }
    return out;
  });
}
