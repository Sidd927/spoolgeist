/**
 * Line templates, variable slots, field declarations and line roles (decisions D52-D55; Claude Code, 4 Dec 2026).
 *
 * WHY. A finite adversarial gate cannot prove an arbitrary regular expression safe: a hidden alternative such as
 * `PATIENT ID : SYN-[0-9]{5}|COMMENT: [A-Z ,]+` passed every gate case and then accepted an unknown comment. So
 * the engine no longer EXECUTES arbitrary regexes for line classification. Every lineMatchExpression must be a
 * LINE TEMPLATE, and the engine runs the RE2 it GENERATES from the parsed template, never the stored string.
 *
 * GRAMMAR. A template is a sequence of
 *   - literal text (plain characters, or a regex metacharacter escaped with a backslash);
 *   - a literal run: one literal character repeated, `={64}`, `-{20,}`, `\.+`;
 *   - a space run: ` +`, ` {n}`, ` {n,m}`;
 *   - a field atom from a CLOSED set: `[0-9]` or `\d` and `[A-Z]` with `{n}`, `{n,m}` or `+` (`[A-Z]+` is capped
 *     at 24), `[0-9.]+`, `[0-9]+(?:\.[0-9]+)?`, or a choice of one character from 2-4 literals (`[YN]`, `[<>]`);
 *   - in an extract only: `(?P<value>…)` and `(?P<unit>…)`. Their bodies may be any RE2 because the engine
 *     validates what they capture: a plain decimal, and exactly the expectedUnit (a unit group without
 *     expectedUnit must be literal text).
 * Nothing else: no alternation, no `.`, `*` or `?`, no other groups, no other classes. `""` and `" *"` (blank
 * lines) are templates of their own. A template must start with literal text and contain at least 3 literal
 * characters, so every line kind has a stable literal identity.
 *
 * SLOTS. Field atoms that touch, or are joined by one of - / : . form a SLOT ("2026-10-31", "23:47", "<200"),
 * captured as a named group f0, f1, … Nothing is inferred about a slot's meaning. A slot is FIXED to the value(s)
 * the onboarding sample printed unless a NAMED person declares it variable with a narrow type (FieldDeclaration).
 * Fixed values and declarations form the FieldPolicy, hash-bound to the validation run and the approval.
 *
 * ROLES. Header, footer and ignore lines have a role with fixed presence rules (ROLE_RULES): optional roles
 * (separator, comment, blank) can never contain a slot, so an optional line can never carry variable content.
 */
import { canonicalJson, sha256Hex } from "./rule-hash.js";
import { compileExpression, runFullMatch } from "./expression-runner.js";

/**
 * Semantics versions (D59; Claude Code, 4 Dec 2026). Both are written into every field policy, so they are part of
 * the gate evidence, the policy hash and the approved-artifact digest. Change a version whenever the grammar or the
 * role rules change meaning: every existing approval then stops running and must be re-reviewed.
 */
export const LINE_TEMPLATE_GRAMMAR_VERSION = "line-template/1";
export const ROLE_SEMANTICS_VERSION = "line-roles/1";
export const SEMANTICS_VERSIONS = { grammar: LINE_TEMPLATE_GRAMMAR_VERSION, roles: ROLE_SEMANTICS_VERSION } as const;

export type FieldType = "digits" | "letters" | "number" | "decimal" | "choice";
/** One variable slot of a template: a run of field atoms joined directly or by one of - / : . */
export interface FieldInfo { name: string; re: string }

export type TemplateElement =
  | { k: "literal"; text: string }
  | { k: "literal-run"; ch: string; min: number; max: number | null }
  | { k: "space"; min: number; max: number | null }
  | { k: "field"; type: FieldType; re: string; min?: number; max?: number | null }
  | { k: "group"; name: "value" | "unit"; body: string };

export interface ParsedTemplate {
  ok: boolean;
  errors: string[];
  elements: TemplateElement[];
  blank: boolean;
  /** Generated RE2 (fields as named groups f0..fn), only when ok. */
  re2?: string;
  fieldTypes?: FieldType[];
  fields?: FieldInfo[];
}

export const BLANK_FORMS: ReadonlySet<string> = new Set(["", " *"]);
const META = new Set([".", "|", "*", "+", "?", "(", ")", "[", "]", "{", "}", "^", "$", "\\"]);
const ESCAPABLE = new Set([...META, "/", "-", "#", ":", "<", ">", "=", "%", "&", "'", '"', ",", ";", "@", "!", "~", "`"]);
const LETTER_CAP = 24;

function quant(s: string, i: number): { min: number; max: number | null; len: number } | null {
  if (s[i] === "+") return { min: 1, max: null, len: 1 };
  const m = /^\{(\d{1,3})(,(\d{0,3}))?\}/.exec(s.slice(i));
  if (!m) return null;
  const min = Number(m[1]);
  const max = m[2] === undefined ? min : m[3] === "" ? null : Number(m[3]);
  if (max !== null && (max < min || max > 400)) return null;
  return { min, max, len: m[0].length };
}
const q = (min: number, max: number | null) => (max === min ? `{${min}}` : max === null ? (min === 1 ? "+" : `{${min},}`) : `{${min},${max}}`);
const esc = (ch: string) => (META.has(ch) ? "\\" + ch : ch);

/** Index just after the ")" that closes the group opened at `start` (which points at "("), or -1. */
function groupEnd(s: string, start: number): number {
  let depth = 0;
  let inClass = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (inClass) { if (c === "]") inClass = false; continue; }
    if (c === "[") inClass = true;
    else if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return i + 1; }
  }
  return -1;
}

export function parseLineTemplate(src: string, kind: "extract" | "ignore" | "header" | "footer", expectedUnit?: string): ParsedTemplate {
  if (BLANK_FORMS.has(src)) return { ok: true, errors: [], elements: [], blank: true, re2: src, fieldTypes: [] };
  const els: TemplateElement[] = [];
  const errors: string[] = [];
  let i = 0;
  const bad = (msg: string) => { errors.push(`at ${i}: ${msg}`); i = src.length; };
  while (i < src.length) {
    const c = src[i]!;
    if (src.startsWith("(?P<value>", i) || src.startsWith("(?P<unit>", i)) {
      const name = src.startsWith("(?P<value>", i) ? "value" : "unit";
      if (kind !== "extract") { bad(`a (?P<${name}>…) group is allowed only in an extract`); break; }
      const end = groupEnd(src, i);
      if (end < 0) { bad("unclosed group"); break; }
      if (els.some((e) => e.k === "group" && e.name === name)) { bad(`two ${name} groups`); break; }
      els.push({ k: "group", name, body: src.slice(i + (name === "value" ? 10 : 9), end - 1) });
      i = end;
      continue;
    }
    if (src.startsWith("[0-9]+(?:\\.[0-9]+)?", i)) { els.push({ k: "field", type: "decimal", re: "[0-9]+(?:\\.[0-9]+)?" }); i += 19; continue; }
    if (c === " ") {
      const qq = quant(src, i + 1);
      if (qq) { els.push({ k: "space", min: qq.min, max: qq.max }); i += 1 + qq.len; }
      else { els.push({ k: "space", min: 1, max: 1 }); i += 1; }
      continue;
    }
    if (c === "[") {
      const close = src.indexOf("]", i);
      if (close < 0) { bad("unclosed class"); break; }
      const cls = src.slice(i, close + 1);
      i = close + 1;
      const qq = quant(src, i);
      if (cls === "[0-9]" || cls === "[A-Z]") {
        if (!qq) { bad(`${cls} needs a quantifier {n}, {n,m} or +`); break; }
        i += qq.len;
        const max = cls === "[A-Z]" && qq.max === null ? Math.max(qq.min, LETTER_CAP) : qq.max;
        els.push({ k: "field", type: cls === "[0-9]" ? "digits" : "letters", re: cls + q(qq.min, max), min: qq.min, max });
        continue;
      }
      if (cls === "[0-9.]") {
        if (src[i] !== "+") { bad("[0-9.] is allowed only as [0-9.]+"); break; }
        i += 1;
        els.push({ k: "field", type: "number", re: "[0-9.]+" });
        continue;
      }
      if (/^\[[^\]\-\\^ ]{2,4}\]$/.test(cls) && !qq) {
        els.push({ k: "field", type: "choice", re: "[" + [...cls.slice(1, -1)].map((x) => (x === "]" ? "\\]" : x)).join("") + "]" });
        continue;
      }
      bad(`character class ${cls} is not an allowed field (allowed: [0-9], [A-Z], [0-9.]+, or a choice of 2-4 literal characters)`);
      break;
    }
    let lit: string;
    if (c === "\\") {
      const n = src[i + 1];
      if (n === "d") {
        i += 2;
        const qq = quant(src, i);
        if (!qq) { bad("\\d needs a quantifier"); break; }
        i += qq.len;
        els.push({ k: "field", type: "digits", re: "[0-9]" + q(qq.min, qq.max), min: qq.min, max: qq.max });
        continue;
      }
      if (n === undefined || !ESCAPABLE.has(n)) { bad(`\\${n ?? ""} is not allowed (only escaped literal characters and \\d)`); break; }
      lit = n;
      i += 2;
    } else if (META.has(c)) {
      bad(`"${c}" is not allowed here (no alternation, wildcards, optional parts or groups outside value/unit)`);
      break;
    } else {
      lit = c;
      i += 1;
    }
    const qq = quant(src, i);
    if (qq) {
      els.push({ k: "literal-run", ch: lit, min: qq.min, max: qq.max });
      i += qq.len;
    } else {
      const last = els[els.length - 1];
      if (last?.k === "literal") last.text += lit;
      else els.push({ k: "literal", text: lit });
    }
  }
  // Anchor: the template starts (after leading spaces) with literal text, and has >= 3 literal non-space characters.
  const firstSolid = els.find((e) => !(e.k === "space") && !(e.k === "literal" && e.text.trim() === ""));
  const literalCount = els.reduce((n, e) => n + (e.k === "literal" ? e.text.replace(/ /g, "").length : e.k === "literal-run" && e.ch !== " " ? e.min : 0), 0);
  if (errors.length === 0 && (firstSolid === undefined || (firstSolid.k !== "literal" && firstSolid.k !== "literal-run") || literalCount < 3)) {
    errors.push("a template must start with literal text and contain at least 3 literal characters (its stable identity)");
  }
  if (kind === "extract" && errors.length === 0 && !els.some((e) => e.k === "group" && e.name === "value")) errors.push("an extract needs a (?P<value>…) group");
  const unitGroup = els.find((e): e is Extract<TemplateElement, { k: "group" }> => e.k === "group" && e.name === "unit");
  if (kind === "extract" && errors.length === 0 && unitGroup && expectedUnit === undefined) {
    const lit = parseLineTemplate("XXX" + unitGroup.body, "ignore");
    if (!lit.ok || lit.elements.some((e) => e.k !== "literal")) errors.push("a (?P<unit>…) group needs expectedUnit, unless its body is literal text");
  }
  if (errors.length) return { ok: false, errors, elements: els, blank: false };
  mergeSlots(els);
  const fieldTypes: FieldType[] = [];
  const fields: FieldInfo[] = [];
  const re2 = els
    .map((e) => {
      switch (e.k) {
        case "literal": return [...e.text].map(esc).join("");
        case "literal-run": return esc(e.ch) + q(e.min, e.max);
        case "space": return e.min === 1 && e.max === 1 ? " " : " " + q(e.min, e.max);
        case "field": {
          fieldTypes.push(e.type);
          const name = `f${fields.length}`;
          fields.push({ name, re: e.re });
          return `(?P<${name}>${e.re})`;
        }
        case "group": return `(?P<${e.name}>${e.body})`;
      }
    })
    .join("");
  return { ok: true, errors: [], elements: els, blank: false, re2, fieldTypes, fields };
}

/**
 * Group field atoms into SLOTS, with no guess about meaning: atoms that touch, or are separated by exactly one of
 * "-", "/", ":" or ".", form one slot ("2026-10-31", "23:47", "<200"). A slot is the unit a human declares.
 */
function mergeSlots(els: TemplateElement[]): void {
  for (let i = 0; i < els.length; i++) {
    const a = els[i];
    if (a?.k !== "field") continue;
    let re = a.re;
    let j = i + 1;
    for (;;) {
      const b = els[j], c = els[j + 1];
      if (b?.k === "field") { re += b.re; j += 1; continue; }
      if (b?.k === "literal" && b.text.length === 1 && "-/:.".includes(b.text) && c?.k === "field") { re += "\\" + b.text + c.re; j += 2; continue; }
      break;
    }
    if (j > i + 1) els.splice(i, j - i, { k: "field", type: a.type, re });
  }
}

// ---------------------------------------------------------------- field declarations and policy
/**
 * The only ways a human may declare a slot variable. Every type is narrow and checked by the engine:
 *   date              a real calendar date (yyyy-mm-dd or mm/dd/yyyy, as printed)
 *   time              a real time (hh:mm or hhmm, as printed)
 *   code   width      digits only, exactly `width` of them (an identifier such as a patient or technician code)
 *   digits min..max   an integer within the range (e.g. a ward number 1..20)
 *   decimal min..max  a plain decimal within the range (exact comparison)
 *   word   vocabulary one of the words the approver listed (e.g. ward names); nothing else
 * The sample's own value must satisfy the declaration, or the gate fails.
 */
export type FieldDeclaration =
  | { type: "date" }
  | { type: "time" }
  | { type: "code"; width: number }
  | { type: "digits"; min: number; max: number }
  | { type: "decimal"; min: string; max: string }
  | { type: "word"; vocabulary: string[] };
export type DeclaredType = FieldDeclaration["type"];
export const DECLARED_TYPES: DeclaredType[] = ["date", "time", "code", "digits", "decimal", "word"];
/** Key "<classification index>:<slot name>", e.g. "3:f1". */
export type FieldDeclarations = Record<string, FieldDeclaration>;
/**
 * What every slot may hold: DECLARED slots vary within their declared type; every other slot is FIXED to the
 * value(s) the onboarding sample showed. Hashed (policyHash) and bound to the validation run and the approval.
 */
export interface FieldPolicy {
  /** Grammar and role-semantics versions the gate ran under (D59). */
  versions: { grammar: string; roles: string };
  declared: FieldDeclarations;
  fixed: Record<string, string[]>;
  /**
   * Optional items a NAMED reviewer confirmed (D60), as sorted keys "line:<i>" or "measurement:<i>". An item the AI
   * proposed as optional but that is not listed here is REQUIRED.
   */
  optional: string[];
}

/** SHA-256 over the rule's content hash and the policy hash: the approved artifact (D59). Integrity, not authentication. */
export function approvedArtifactDigest(ruleContentHash: string, policyHashValue: string): string {
  return sha256Hex(canonicalJson({ rule: ruleContentHash, policy: policyHashValue }));
}

/** Why a policy's versions are not the engine's current ones, or null. */
export function versionProblem(policy: FieldPolicy): string | null {
  const v = policy.versions;
  if (!v || v.grammar !== LINE_TEMPLATE_GRAMMAR_VERSION || v.roles !== ROLE_SEMANTICS_VERSION) {
    return `approved under ${v ? `${v.grammar} / ${v.roles}` : "no recorded versions"}; this engine is ${LINE_TEMPLATE_GRAMMAR_VERSION} / ${ROLE_SEMANTICS_VERSION}`;
  }
  return null;
}

/**
 * Items the rule itself proposes as OPTIONAL (D60): non-blank lines whose role is optional (separator, comment) and
 * measurements with required:false. Each must be shown to the reviewer and stays required unless confirmed.
 */
export interface OptionalItem { key: string; kind: "line" | "measurement"; index: number; label: string }
export function optionalCandidates(rule: { lineClassifications: readonly ({ kind: "extract"; measurementName: string; required?: boolean; lineMatchExpression: string } | { kind: "header" | "footer" | "ignore"; lineMatchExpression: string; role?: LineRole })[] }): OptionalItem[] {
  const out: OptionalItem[] = [];
  rule.lineClassifications.forEach((c, i) => {
    if (c.kind === "extract") {
      if (c.required === false) out.push({ key: `measurement:${i}`, kind: "measurement", index: i, label: `measurement "${c.measurementName}"` });
    } else {
      const role = roleOf(c);
      if (role !== "blank" && !ROLE_RULES[role].required) out.push({ key: `line:${i}`, kind: "line", index: i, label: `${role} line "${templateLiteralText(c.lineMatchExpression, c.kind)}"` });
    }
  });
  return out;
}

/** The printed text a slot-free template stands for (escapes removed), for people; the expression if it is not one. */
export function templateLiteralText(src: string, kind: "header" | "footer" | "ignore"): string {
  const t = parseLineTemplate(src, kind);
  if (!t.ok || t.elements.some((e) => e.k === "field" || e.k === "group")) return src;
  return t.elements.map((e) => (e.k === "literal" ? e.text : e.k === "literal-run" ? e.ch.repeat(e.min) : e.k === "space" ? " ".repeat(Math.max(1, e.min)) : "")).join("");
}

/** SHA-256 of the canonical policy: what the validation run and the approval bind to. */
export function policyHash(policy: FieldPolicy): string {
  return sha256Hex(canonicalJson(policy));
}

/** Every variable slot of a rule, with the value(s) the sample shows: what a reviewer declares, or leaves fixed. */
export function listFieldSlots(rule: { lineClassifications: readonly { kind: "extract" | "ignore" | "header" | "footer"; lineMatchExpression: string; expectedUnit?: string }[] }, sampleLines: readonly string[]): { key: string; classificationIndex: number; kind: string; sampleValues: string[]; lines: number[] }[] {
  const out: { key: string; classificationIndex: number; kind: string; sampleValues: string[]; lines: number[] }[] = [];
  rule.lineClassifications.forEach((c, i) => {
    const t = parseLineTemplate(c.lineMatchExpression, c.kind, c.expectedUnit);
    if (!t.ok || !t.fields?.length) return;
    // RE2 through the engine's own runner: a value/unit group body may use syntax a JS RegExp does not accept.
    const compiled = compileExpression(t.re2!);
    const matches = sampleLines.map((l) => runFullMatch(compiled, l));
    for (const f of t.fields) {
      const values: string[] = [];
      const lines: number[] = [];
      matches.forEach((m, n) => { const v = m?.namedGroups[f.name]; if (v !== null && v !== undefined) { values.push(v); lines.push(n); } });
      out.push({ key: `${i}:${f.name}`, classificationIndex: i, kind: c.kind, sampleValues: [...new Set(values)], lines });
    }
  });
  return out;
}

export function validDate(v: string): boolean {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const us = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (!iso && !us) return false;
  const [y, mo, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(us![3]), Number(us![1]), Number(us![2])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
export function validTime(v: string): boolean {
  const m = /^(\d{2}):?(\d{2})$/.exec(v);
  return !!m && Number(m[1]) < 24 && Number(m[2]) < 60;
}
const PLAIN_DECIMAL = /^-?[0-9]{1,9}(\.[0-9]{1,6})?$/;
function cmpDec(a: string, b: string): number {
  // exact comparison of plain decimals (both validated): sign, integer length, then digits
  const na = a.startsWith("-"), nb = b.startsWith("-");
  if (na !== nb) return na ? -1 : 1;
  const [ai = "", af = ""] = a.replace("-", "").split(".");
  const [bi = "", bf = ""] = b.replace("-", "").split(".");
  const ia = ai.replace(/^0+(?=\d)/, ""), ib = bi.replace(/^0+(?=\d)/, "");
  let c = ia.length !== ib.length ? (ia.length < ib.length ? -1 : 1) : ia < ib ? -1 : ia > ib ? 1 : 0;
  if (c === 0) { const n = Math.max(af.length, bf.length); const fa = af.padEnd(n, "0"), fb = bf.padEnd(n, "0"); c = fa < fb ? -1 : fa > fb ? 1 : 0; }
  return na ? -c : c;
}

/** Why a value does not satisfy a declaration, or null. */
export function declarationAllows(d: FieldDeclaration, value: string): string | null {
  switch (d.type) {
    case "date": return validDate(value) ? null : `"${value}" is not a real date`;
    case "time": return validTime(value) ? null : `"${value}" is not a real time`;
    case "code": return new RegExp(`^[0-9]{${d.width}}$`).test(value) ? null : `"${value}" is not a ${d.width}-digit code`;
    case "digits": return /^[0-9]{1,9}$/.test(value) && Number(value) >= d.min && Number(value) <= d.max ? null : `"${value}" is not an integer in ${d.min}..${d.max}`;
    case "decimal": return PLAIN_DECIMAL.test(value) && cmpDec(value, d.min) >= 0 && cmpDec(value, d.max) <= 0 ? null : `"${value}" is not a decimal in ${d.min}..${d.max}`;
    case "word": return d.vocabulary.includes(value) ? null : `"${value}" is not one of the approved words ${d.vocabulary.join(", ")}`;
  }
}

/** Why a declaration is malformed, or null. */
export function declarationShapeProblem(d: FieldDeclaration): string | null {
  switch (d?.type) {
    case "date": case "time": return Object.keys(d).length === 1 ? null : "date/time take no parameters";
    case "code": return Number.isInteger(d.width) && d.width >= 1 && d.width <= 20 ? null : "code needs width 1-20";
    case "digits": return Number.isInteger(d.min) && Number.isInteger(d.max) && d.min >= 0 && d.min <= d.max && d.max <= 999999999 ? null : "digits needs integer min <= max";
    case "decimal": return PLAIN_DECIMAL.test(d.min) && PLAIN_DECIMAL.test(d.max) && cmpDec(d.min, d.max) <= 0 ? null : "decimal needs plain-decimal min <= max";
    case "word": return Array.isArray(d.vocabulary) && d.vocabulary.length >= 1 && d.vocabulary.length <= 50 && d.vocabulary.every((w) => /^[A-Z]{1,24}$/.test(w)) ? null : "word needs a vocabulary of 1-50 uppercase words";
    default: return `unknown type ${String((d as { type?: unknown })?.type)}`;
  }
}

/** Why a captured slot value is not allowed, or null. With no policy (proposal evaluation), nothing is checked. */
export function fieldProblem(key: string, value: string, policy: FieldPolicy | undefined): string | null {
  if (!policy) return null;
  const d = policy.declared[key];
  if (d) return declarationAllows(d, value);
  const fixed = policy.fixed[key];
  if (!fixed) return `has no approved policy`;
  return fixed.includes(value) ? null : `"${value}" differs from the approved value ${fixed.map((x) => JSON.stringify(x)).join(" or ")}`;
}

// ---------------------------------------------------------------- line roles
export type LineRole = "title" | "identity" | "column-header" | "end-marker" | "separator" | "comment" | "blank";
/** Presence rules are fixed per role: optional roles can never carry a variable field. */
export const ROLE_RULES: Record<LineRole, { required: boolean; fieldsAllowed: boolean }> = {
  title: { required: true, fieldsAllowed: true },
  identity: { required: true, fieldsAllowed: true },
  "column-header": { required: true, fieldsAllowed: false },
  "end-marker": { required: true, fieldsAllowed: true },
  separator: { required: false, fieldsAllowed: false },
  comment: { required: false, fieldsAllowed: false },
  blank: { required: false, fieldsAllowed: false },
};
export const ROLES_BY_KIND: Record<"header" | "footer" | "ignore", readonly LineRole[]> = {
  header: ["title", "identity", "column-header"],
  footer: ["end-marker"],
  ignore: ["identity", "separator", "comment", "blank"],
};
/**
 * The role of a non-extract classification: the declared one, or (for rules written before roles existed) one
 * derived from kind and template: header -> title, footer -> end-marker, ignore -> blank | comment | identity.
 */
export function roleOf(c: { kind: "header" | "footer" | "ignore"; lineMatchExpression: string; role?: LineRole }): LineRole {
  if (c.role) return c.role;
  if (c.kind === "header") return "title";
  if (c.kind === "footer") return "end-marker";
  if (BLANK_FORMS.has(c.lineMatchExpression)) return "blank";
  const t = parseLineTemplate(c.lineMatchExpression, "ignore");
  return t.ok && (t.fields?.length ?? 0) === 0 ? "comment" : "identity";
}
/** Problems with a declared/derived role, or []. */
export function roleProblems(c: { kind: "header" | "footer" | "ignore"; lineMatchExpression: string; role?: LineRole }): string[] {
  const role = roleOf(c);
  const out: string[] = [];
  if (!ROLES_BY_KIND[c.kind].includes(role)) out.push(`role "${role}" is not allowed for a ${c.kind}`);
  if (role === "blank" && !BLANK_FORMS.has(c.lineMatchExpression)) out.push(`role "blank" needs the pattern "" or " *"`);
  const t = parseLineTemplate(c.lineMatchExpression, c.kind);
  if (t.ok && !ROLE_RULES[role].fieldsAllowed && (t.fields?.length ?? 0) > 0) out.push(`an optional or literal role ("${role}") cannot contain a variable field`);
  return out;
}
