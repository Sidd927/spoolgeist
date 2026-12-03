/**
 * Field declarations (D54; Claude Code, 4 Dec 2026): the named reviewer declares which slots of a printout may vary, and how narrowly.
 * Nothing is pre-selected: every slot is fixed to the value printed in the sample unless the named reviewer
 * chooses a type. Narrow parameters default to the sample value itself, so widening is always explicit.
 */
import { listFieldSlots, optionalCandidates, type DeclaredType, type FieldDeclaration, type FieldDeclarations, type ExtractionRule } from "@spoolgeist/core";

export interface DeclState {
  type: DeclaredType | "fixed";
  /** word: comma-separated vocabulary; digits/decimal: "min-max". */
  param: string;
}

export function toDeclarations(rule: ExtractionRule, lines: readonly string[], st: Record<string, DeclState>): { declarations: FieldDeclarations; errors: string[] } {
  const declarations: FieldDeclarations = {};
  const errors: string[] = [];
  for (const sl of listFieldSlots(rule, lines)) {
    const s = st[sl.key];
    if (!s || s.type === "fixed") continue;
    const sample = sl.sampleValues[0] ?? "";
    let d: FieldDeclaration | null = null;
    const range = /^\s*(-?[0-9.]+)\s*-\s*(-?[0-9.]+)\s*$/.exec(s.param);
    switch (s.type) {
      case "date": d = { type: "date" }; break;
      case "time": d = { type: "time" }; break;
      case "code": d = { type: "code", width: sample.length }; break;
      case "digits": d = range ? { type: "digits", min: Number(range[1]), max: Number(range[2]) } : null; break;
      case "decimal": d = range ? { type: "decimal", min: range[1]!, max: range[2]! } : null; break;
      case "word": {
        const words = s.param.split(",").map((w) => w.trim().toUpperCase()).filter(Boolean);
        d = words.length ? { type: "word", vocabulary: [...new Set(words)] } : null;
        break;
      }
    }
    if (d) declarations[sl.key] = d;
    else errors.push(`${sl.key}: give ${s.type === "word" ? "the allowed words, separated by commas" : "a range such as 1-20"}`);
  }
  return { declarations, errors };
}

/** (D60) The optional items the reviewer ticked, as sorted keys. Unticked items stay REQUIRED. */
export function toOptional(optional: Record<string, boolean>): string[] {
  return Object.keys(optional).filter((k) => optional[k]).sort();
}

export function FieldDeclarationsEditor({ rule, lines, value, onChange, name, onName, optional = {}, onOptional }: {
  rule: ExtractionRule;
  lines: readonly string[];
  value: Record<string, DeclState>;
  onChange: (v: Record<string, DeclState>) => void;
  name: string;
  onName: (n: string) => void;
  /** (D60) Optional-item confirmations, keyed "line:<i>" / "measurement:<i>". */
  optional?: Record<string, boolean>;
  onOptional?: (v: Record<string, boolean>) => void;
}) {
  const slots = listFieldSlots(rule, lines);
  const candidates = optionalCandidates(rule);
  if (slots.length === 0 && candidates.length === 0) return null;
  const set = (key: string, patch: Partial<DeclState>, sample: string) => {
    const cur = value[key] ?? { type: "fixed", param: "" };
    const next = { ...cur, ...patch };
    if (patch.type) next.param = patch.type === "word" ? sample : patch.type === "digits" || patch.type === "decimal" ? `${sample}-${sample}` : "";
    onChange({ ...value, [key]: next });
  };
  return (
    <fieldset className="stack" style={{ border: "1px solid var(--line)", padding: 12 }}>
      <legend>Which parts change from one printout to the next?</legend>
      <label className="row" style={{ gap: 8 }}>
        <span>Your name (you will approve what you declare)</span>
        <input type="text" value={name} onChange={(e) => onName(e.target.value)} autoComplete="name" />
      </label>
      <p className="small muted">Every value below is fixed to what this printout shows unless you choose a type. A fixed value that differs on a later printout refuses that printout. Keep each type as narrow as the real variation: a code has the printed width, words and ranges start at the printed value and widen only by what you type.</p>
      {candidates.length > 0 && (
        <div className="stack" role="group" aria-label="Items the AI proposed as optional">
          <p><strong>The AI's draft proposes {candidates.length === 1 ? "this item" : "these items"} as optional.</strong> Each stays <strong>required</strong> unless you tick it. A ticked item may be missing from a later printout; its absence is then reported as a note, never hidden.</p>
          {candidates.map((c) => (
            <label key={c.key} className="row" style={{ gap: 8 }}>
              <input type="checkbox" aria-label={`optional ${c.key}`} checked={!!optional[c.key]} onChange={(e) => onOptional?.({ ...optional, [c.key]: e.target.checked })} />
              <span className="small">May be missing: {c.label}</span>
            </label>
          ))}
        </div>
      )}
      {slots.map((sl) => {
        const s = value[sl.key] ?? { type: "fixed" as const, param: "" };
        const sample = sl.sampleValues[0] ?? "";
        return (
          <div key={sl.key} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="mono small">line {sl.lines.map((n) => n + 1).join(", ")}: {JSON.stringify(sl.sampleValues.join(" | "))}</span>
            <select aria-label={`slot ${sl.key}`} value={s.type} onChange={(e) => set(sl.key, { type: e.target.value as DeclState["type"] }, sample)}>
              <option value="fixed">fixed (as printed)</option>
              <option value="date">varies: a real date</option>
              <option value="time">varies: a real time</option>
              <option value="code">varies: a {sample.length}-digit code</option>
              <option value="digits">varies: a whole number in a range</option>
              <option value="decimal">varies: a decimal in a range</option>
              <option value="word">varies: one of these words</option>
            </select>
            {(s.type === "word" || s.type === "digits" || s.type === "decimal") && (
              <input type="text" aria-label={`slot ${sl.key} ${s.type === "word" ? "allowed words" : "range"}`} value={s.param} onChange={(e) => set(sl.key, { param: e.target.value }, sample)} />
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
