import { useEffect, useMemo, useState } from "react";
import { parseRuleProposal, runValidationGate, type ValidationResult } from "@spoolgeist/core";
import { useApp } from "../context.js";
import { CBC_CLEAN, LIPID_ONBOARD } from "../demo/samples.js";
import { RECORDINGS } from "../demo/recordings.js";
import { makeReport, process, otherSamples, seedState } from "../state.js";
import { naiveExtract } from "../naive.js";
import { href } from "../router.js";
import { useReplay, useSeenOnce } from "../replay.js";
import { loosenOnePattern } from "../rule-edits.js";
import { Printout } from "../components/Printout.js";
import { MutationMatrix } from "../components/MutationMatrix.js";
import { RuleSummary } from "../components/RuleSummary.js";
import { Ghost, IconCheck, IconCross, IconWarn } from "../components/icons.js";
import { RESULT, fmtDate, shortHash } from "../components/status.js";
import { findings } from "../verification.js";
import { startTour } from "./Tour.js";
import { groupCases } from "../gate-groups.js";
import { PUBLISHED_EVALUATION as EV } from "../eval/published.js";

declare const performance: { now(): number };

const HGB = 8; // line 9 of the CBC printout
const ADDED = "  HIV REACTIVE";
const MODES = [["original", "As printed", "Printed"], ["tampered", "Two words added", "+2 words"], ["custom", "Write your own", "Your own"]] as const;

/** The overview argues by demonstration: every panel runs the real engine on synthetic data. */
export function Overview() {
  return (
    <div className="overview">
      <Hero />
      <Accounting />
      <Proposal />
      <Gate />
      <Payoff />
    </div>
  );
}

function Hero() {
  // Always the seeded CBC rule, so the comparison is stable whatever the visitor did elsewhere.
  const seed = useMemo(() => seedState(), []);
  const cbc = seed.records.find((r) => r.rule.layoutId === "cbc")!;
  const [mode, setMode] = useState<"original" | "tampered" | "custom">("tampered");
  const [custom, setCustom] = useState(CBC_CLEAN[HGB] + "  RESULT AMENDED");
  const line9 = mode === "original" ? CBC_CLEAN[HGB]! : mode === "tampered" ? CBC_CLEAN[HGB] + ADDED : custom;
  const lines = useMemo(() => CBC_CLEAN.map((l, i) => (i === HGB ? line9 : l)), [line9]);

  const naive = useMemo(() => naiveExtract(cbc.rule, lines), [cbc, lines]);
  const { result, ms } = useMemo(() => {
    const t0 = performance.now();
    const r = process(seed, makeReport(lines, "overview", "2026-12-01T00:00:00.000Z", "overview"));
    return { result: r, ms: performance.now() - t0 };
  }, [seed, lines]);
  const changed = line9 !== CBC_CLEAN[HGB];
  const skipped = naive.ignoredLines.filter((i) => (lines[i] ?? "").trim() !== "").length;
  const hgbNaive = naive.values.find((v) => v.name === "Hemoglobin");
  // The search is wrong only when it reports a hemoglobin value that Spoolgeist would not release.
  const naiveWrong = changed && !!hgbNaive && result.state !== "accepted";
  const appended = changed && line9.startsWith(CBC_CLEAN[HGB]!) ? line9.slice(CBC_CLEAN[HGB]!.length) : null;
  const onlySpaces = appended !== null && appended.trim() === "";
  const f = findings(result);
  const compare = compareReaders(changed, !!hgbNaive, result.state, naive.values.length);
  const tone = result.state === "accepted" ? "ok" : result.state === "refusal" ? "bad" : result.state === "review" ? "warn" : "unknown";
  const R = RESULT[result.state];
  const sgHeading =
    result.state === "accepted" ? `Accepted: all ${result.lineAccountingSummary.totalLines} lines explained`
      : result.state === "refusal"
        ? result.lineAccountingSummary.unexplainedLines > 0
          ? `Refused: ${result.lineAccountingSummary.unexplainedLines} line${result.lineAccountingSummary.unexplainedLines === 1 ? "" : "s"} not explained`
          : `Refused: ${f.primary[0]?.title ?? "the printout is incomplete"}`
        : result.state === "review" ? "Held for a person to decide" : "Not recognised as a known layout";
  const naiveSummary = hgbNaive ? `reports success with ${naive.values.length} values` : "finds no hemoglobin value";
  const announce = useSettled(`${compare} Search-based extractor: ${naiveSummary}. Spoolgeist: ${sgHeading}.`);

  return (
    <section className="ov-hero" aria-labelledby="ov-h1">
      <div className="ov-hero-inner">
        <div className="ov-pitch">
          <h1 id="ov-h1">Read every line of a legacy printout, or refuse it.</h1>
          <p className="ov-lede">
            For hospital lab systems that can only print. An AI drafts each layout&apos;s rule once and a named person approves it. After that, no AI reads a single printout.
          </p>
          <div className="row ov-ctas">
            <button className="btn btn-invert" onClick={() => startTour()}>Take the 3-minute guided demo</button>
            <a className="btn btn-on-dark" href={href("queue")}>Open the workspace</a>
          </div>
          <p className="ov-fine">Synthetic data only. Not a medical device.</p>
        </div>

        <div className="ov-stage" aria-labelledby="duel-h">
          <h2 id="duel-h" className="duel-h">Change line 9 and watch both readers</h2>
          <div className="duel-controls" role="radiogroup" aria-label="Line 9 of the printout">
            {MODES.map(([m, label, short], i) => (
              <button key={m} role="radio" aria-checked={mode === m} aria-label={label} tabIndex={mode === m ? 0 : -1} className={`seg${mode === m ? " is-on" : ""}`}
                onClick={() => setMode(m)}
                onKeyDown={(e) => {
                  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  const next = MODES[(i + d + MODES.length) % MODES.length]![0];
                  setMode(next);
                  (e.currentTarget.parentElement?.children[(i + d + MODES.length) % MODES.length] as HTMLElement | undefined)?.focus();
                }}><span className="seg-long">{label}</span><span className="seg-short" aria-hidden="true">{short}</span></button>
            ))}
          </div>
          {mode === "custom" && (
            <label className="field duel-input">
              <span>Line 9, as it will be printed</span>
              <input type="text" value={custom} onChange={(e) => setCustom(e.target.value)} spellCheck={false} maxLength={200} className="mono" aria-describedby="duel-hint" />
              <span id="duel-hint" className="duel-hint">Try 13,5 or 99.9 for the value, another unit, a space at the end, or clear the line.</span>
            </label>
          )}
          <p className="line9" aria-hidden="true">
            <span className="line9-n">Line 9</span>
            <code>{appended !== null ? <>{CBC_CLEAN[HGB]}<mark>{onlySpaces ? appended.replace(/ /g, "\u2420") : appended}</mark></> : line9 || "(blank line)"}</code>
          </p>
          <p className={`duel-peek is-${tone}`} aria-hidden="true">{compare} <strong>Spoolgeist: {R.word.toLowerCase()}.</strong></p>
          <Printout lines={lines} result={result} annotate={false} selected={null} follow={false}
            added={appended !== null && !onlySpaces ? { line: HGB, from: CBC_CLEAN[HGB]!.length } : undefined}
            label="Synthetic CBC printout used in the comparison" />
        </div>
      </div>

      <div className="duel">
        <p className="duel-compare" aria-hidden="true">{compare}</p>
        <p className="sr-only" role="status">{announce}</p>
        <div className={`duel-col is-naive${naiveWrong ? " is-danger" : ""}`}>
          <h3>A search-based extractor</h3>
          <p className="duel-sub">The same approved patterns, searched within each line, as most extractors do.</p>
          <p className={`duel-verdict ${hgbNaive ? "" : "is-bad"}`}>
            {hgbNaive ? <>{naiveWrong ? null : <IconCheck />}Reports success: {naive.values.length} values</> : <><IconCross />Finds no hemoglobin value</>}
          </p>
          <ul className="duel-list">
            {naive.values.map((v) => <li key={v.name}><span>{v.name}</span><span className="val">{v.value} {v.unit}</span></li>)}
          </ul>
          <p className="duel-note">
            {!hgbNaive
              ? <>Hemoglobin is simply missing from its output, and nothing says why. {skipped} printed lines were passed over because no pattern matched them.</>
              : onlySpaces
                ? <>Line 9 now ends with {appended!.length} extra space{appended!.length === 1 ? "" : "s"}. {result.state === "accepted" ? "Both readers treat trailing spaces as print padding." : `The search ignores ${appended!.length === 1 ? "it" : "them"}.`} The other {skipped} printed lines were passed over because no pattern matched them.</>
                : appended !== null
                  ? <>Line 9 now also says <code>{JSON.stringify(appended.trim())}</code>. Nothing reports it. The other {skipped} printed lines were passed over because no pattern matched them.</>
                  : changed && !naiveWrong
                    ? <>Both read hemoglobin as <code>{hgbNaive.value} {hgbNaive.unit}</code>. The search also passed over {skipped} printed lines because no pattern matched them.</>
                    : changed
                      ? <>It read hemoglobin as <code>{hgbNaive.value} {hgbNaive.unit}</code> and reports success. {skipped} printed lines were passed over because no pattern matched them.</>
                      : <>{skipped} printed lines were passed over because no pattern matched them. On this printout that happens to be harmless.</>}
          </p>
        </div>
        <div className={`duel-col is-sg is-${tone}`}>
          <h3>Spoolgeist</h3>
          <p className="duel-sub">The same rule, but every line must match it completely.</p>
          <p className={`duel-verdict is-${tone}`}><R.Icon />{sgHeading}</p>
          {result.state === "refusal" ? (
            <ul className="duel-list">
              {f.primary.map((x, k) => (
                <li key={k} className="is-ghost">
                  <span><Ghost />{x.line !== null ? `Line ${x.line + 1}` : "Missing"}</span>
                  <span>{x.line === null ? x.title : x.reason === "unexplained" ? "not explained by the rule" : x.title.replace(/ on line \d+/, "")}</span>
                </li>
              ))}
              {f.alsoUnverified.map((m) => <li key={m}><span>Also not verified</span><span>{m}</span></li>)}
              <li><span>Values released</span><span className="val">none</span></li>
            </ul>
          ) : result.state === "review" ? (
            <ul className="duel-list">
              {f.review.map((x, k) => <li key={k} className="is-warn"><span><IconWarn />{x.title}</span></li>)}
              <li><span>Values released</span><span className="val">none, held for review</span></li>
              {result.extractedValues.map((v) => (
                <li key={v.measurementId} className="is-held"><span>{v.measurementName}</span><span className="val">{v.rawValue} {v.unit}, held</span></li>
              ))}
            </ul>
          ) : (
            <ul className="duel-list">{result.extractedValues.map((v) => (
              <li key={v.measurementId}><span>{v.measurementName}</span><span className="val">{v.rawValue} {v.unit}</span></li>
            ))}</ul>
          )}
          {result.state === "refusal" && <p className="duel-note"><a className="on-dark-link" href={href("jobs/cbc-whisper")}>See a refused printout in the workspace</a></p>}
          {result.state === "review" && <p className="duel-note"><a className="on-dark-link" href={href("jobs/cbc-implausible")}>See a held printout in the workspace</a></p>}
          <p className="duel-note">Checked in {ms < 1 ? "under 1 ms" : `${ms.toFixed(1)} ms`}, with 0 AI calls.</p>
        </div>
      </div>
    </section>
  );
}

/** The latest value once it has stopped changing, so a status region announces a settled result, not every keystroke. */
function useSettled(value: string, ms = 700): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** One sentence that judges both readers against what happened to line 9, so the columns' state colours are never read as the verdict. */
export function compareReaders(changed: boolean, naiveReadHgb: boolean, state: string, naiveCount: number): string {
  if (!changed) return state === "accepted" && naiveReadHgb ? `As printed, both readers return the same ${naiveCount} values.` : "The two readers disagree on this printout.";
  if (state === "accepted") return naiveReadHgb ? "Both readers accept this version of line 9." : "Only Spoolgeist read hemoglobin from this line.";
  if (state === "refusal") return naiveReadHgb ? "Only Spoolgeist noticed that line 9 changed." : "Neither released a hemoglobin value. Only Spoolgeist says why.";
  if (state === "review") return naiveReadHgb ? "Only Spoolgeist stopped this report for a person to check." : "Spoolgeist stopped this report for a person to check.";
  return "Spoolgeist no longer recognises this printout, so it reads nothing from it.";
}

function Chapter({ title, children, artifact, id, wide }: { title: string; children: React.ReactNode; artifact: React.ReactNode; id: string; wide?: boolean }) {
  return (
    <section className={`chapter${wide ? " is-wide" : ""}`} aria-labelledby={id}>
      <div className="chapter-text">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
      <div className="chapter-artifact">{artifact}</div>
    </section>
  );
}

function Accounting() {
  const seed = useMemo(() => seedState(), []);
  const result = useMemo(() => process(seed, makeReport(CBC_CLEAN, "acc", "2026-12-01T00:00:00.000Z", "overview")), [seed]);
  const [sel, setSel] = useState<number | null>(8);
  const s = result.lineAccountingSummary;
  return (
    <Chapter wide id="ch-acc" title="Every line is accounted for, and every value traces back"
      artifact={<Printout lines={CBC_CLEAN} result={result} selected={sel} onSelect={setSel} follow={false} label="Accounted printout" />}>
      <p>A rule says what every line of a layout is: a result to read, or fixed text such as a header. Spoolgeist checks each line against it from the first character to the last.</p>
      <div className="acct" role="img" aria-label={`${s.extractedLines} lines read as results, ${s.ignoredLines} fixed text, ${s.unexplainedLines} unexplained`}>
        <span className="acct-read" style={{ flex: s.extractedLines }} /><span className="acct-fixed" style={{ flex: s.ignoredLines }} />
        {s.unexplainedLines > 0 && <span className="acct-bad" style={{ flex: s.unexplainedLines }} />}
      </div>
      <p className="small muted">{s.extractedLines} read as results, {s.ignoredLines} fixed text, {s.unexplainedLines} unexplained.</p>
      <div className="chip-row" role="group" aria-label="Show where a value came from">
        {result.extractedValues.map((v) => (
          <button key={v.measurementId} className={`chip${sel === v.provenance.lineNumber ? " is-on" : ""}`} aria-pressed={sel === v.provenance.lineNumber} onClick={() => setSel(v.provenance.lineNumber)}>
            {v.measurementName} <span className="val">{v.rawValue}</span>
          </button>
        ))}
      </div>
      <p className="small muted">Select a value: the exact printed characters it came from are marked.</p>
    </Chapter>
  );
}

function Proposal() {
  const rec = RECORDINGS.lipid;
  const rule = useMemo(() => parseRuleProposal(rec.responseText).rule!, [rec]);
  return (
    <Chapter id="ch-ai" title="AI proposes a rule, once per layout"
      artifact={<div className="panel panel-pad"><RuleSummary rule={rule} /></div>}>
      <p>The rest of this page switches to a different printout: a lipid profile from another lab system, which no rule knows yet. For a printout like that, a model drafts a rule. Its answer is untrusted text: it arrives as a draft that cannot read a single printout.</p>
      <details className="disclose">
        <summary>Show the lipid printout</summary>
        <pre className="code" aria-label="Synthetic lipid printout">{LIPID_ONBOARD.map((l, i) => `${String(i + 1).padStart(2, " ")}  ${l}`).join("\n")}</pre>
      </details>
      <dl className="facts compact">
        <dt>Model</dt><dd className="mono">{rec.aiModel}</dd>
        <dt>Recorded</dt><dd>{fmtDate(rec.capturedAt)}</dd>
        <dt>Prompt fingerprint</dt><dd className="hash">SHA-256 {shortHash(rec.promptHash)}</dd>
      </dl>
      <p className="small muted">This demo replays that recorded response. It makes no live AI calls.</p>
    </Chapter>
  );
}

/** Gate groups that check the rule or the clean sample rather than attack the printout. */
const NOT_ATTACKS = new Set(["structure", "clean"]);

function listTitles(titles: string[]): string {
  const q = titles.map((t) => `“${t}”`);
  return q.length < 2 ? (q[0] ?? "") : `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}`;
}

function Gate() {
  const base = useMemo(() => parseRuleProposal(RECORDINGS.lipid.responseText).rule!, []);
  const [loose, setLoose] = useState(false);
  const [run, setRun] = useState(0);
  const { result, ms, change } = useMemo(() => {
    const e = loose ? loosenOnePattern(base) : null;
    const rule = e?.rule ?? base;
    const t0 = performance.now();
    const r: ValidationResult = runValidationGate({ rule, sampleLines: LIPID_ONBOARD, otherLayoutSamples: otherSamples("lipid"), ranAt: "2026-12-01T00:00:00.000Z" });
    return { result: r, ms: performance.now() - t0, change: e };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, loose, run]);
  const [ref, visible] = useSeenOnce<HTMLDivElement>();
  const { shown, replaying } = useReplay(result.cases.length, `ov-gate-${loose}-${run}`, { msPerStep: 28, ready: visible });
  const passed = result.cases.filter((c) => c.passed).length;
  const groups = useMemo(() => groupCases(result), [result]);
  const attacks = groups.filter((g) => !NOT_ATTACKS.has(g.id)).reduce((n, g) => n + g.cases.length, 0);
  const failing = groups.filter((g) => g.passed < g.cases.length);
  return (
    <Chapter id="ch-gate" title="Then the gate tries to break it"
      artifact={
        <div className="panel" ref={ref}>
          <div className="panel-head">
            <h3>{replaying ? "Showing each case…" : result.passed ? `All ${result.cases.length} checks passed, including ${attacks} attacks` : `Rule rejected: ${result.cases.length - passed} of ${result.cases.length} checks failed`}</h3>
            <span className="small muted">{run === 0 ? `ran in ${ms.toFixed(1)} ms` : `run ${run + 1} took ${ms.toFixed(1)} ms`}</span>
          </div>
          <div className="panel-pad"><MutationMatrix key={`${loose}-${run}`} result={result} sample={LIPID_ONBOARD} shown={shown} /></div>
        </div>
      }>
      <p>The gate builds tampered copies of the lipid printout and runs the draft against each one: words appended to every line, a foreign line, values and units swapped, results removed or doubled, other layouts. Every one must be refused or sent to a person.</p>
      <div className="row">
        <button className="btn" onClick={() => setRun((n) => n + 1)}>Run the gate again</button>
        <button className={`btn${loose ? " btn-primary" : ""}`} aria-pressed={loose} onClick={() => setLoose((v) => !v)}>
          {loose ? "Restore the AI's pattern" : "Loosen one pattern"}
        </button>
      </div>
      {loose && change && (
        <p className="callout is-bad small">
          The pattern <code>{change.before}</code> now also accepts anything after it. The gate rejects the rule: it fails {listTitles(failing.map((g) => g.title))}.
          {failing.some((g) => !NOT_ATTACKS.has(g.id)) && " The attack that gets through is selected below."}
        </p>
      )}
      <p className="small muted">This is the real gate, run in your browser on the recorded draft. The cells reveal in the order they ran.</p>
    </Chapter>
  );
}

function Payoff() {
  const { state } = useApp();
  const active = state.records.filter((r) => r.status === "active").length;
  return (
    <section className="payoff" aria-labelledby="ch-pay">
      <div className="payoff-inner">
        <h2 id="ch-pay">A person signs it. After that, zero AI.</h2>
        <p className="ov-lede">Approval needs a typed name and is bound to the rule&apos;s exact content: change one character and the approval is void. Every later printout of that layout is read deterministically, with every line accounted for.</p>
        <ol className="lifeline" aria-label="Rule lifecycle">
          <li><strong>AI drafts</strong><span>untrusted, cannot read</span></li>
          <li><strong>Gate checks</strong><span>every attack refused or held</span></li>
          <li><strong>A person approves</strong><span>name bound to the hash</span></li>
          <li className="is-on"><strong>In use</strong><span>0 AI calls per printout</span></li>
        </ol>
        <h3 className="evidence-h">Measured on synthetic attacks</h3>
        <div className="evidence-strip">
          <p><strong>{EV.unsafeGenerated.toLocaleString("en")}</strong><span>generated attacks on {EV.layouts} layouts</span></p>
          <p><strong>{EV.unsafeAccepted}</strong><span>accepted by Spoolgeist</span></p>
          <p><strong>{(100 * EV.searchSucceeded / EV.unsafeGenerated).toFixed(1)}%</strong><span>reported as success by a search using the same patterns</span></p>
          <p><strong>{(100 * EV.benignAccepted / EV.benignGenerated).toFixed(0)}%</strong><span>of {EV.benignGenerated.toLocaleString("en")} legitimate variants accepted</span></p>
        </div>
        <p className="ov-fine">Synthetic layouts and seeded attacks; method and limits in <a className="on-dark-link" href="https://github.com/Sidd927/spoolgeist/blob/main/docs/EVALUATION.md">EVALUATION.md</a>. Not evidence about real printouts.</p>
        <div className="row ov-ctas">
          <button className="btn btn-invert" onClick={() => startTour(3)}>Teach it a layout in the guided demo</button>
          <a className="btn btn-on-dark" href={href("queue")}>Open the workspace</a>
          <a className="btn btn-on-dark" href={href("how-it-works")}>How it works and its limits</a>
        </div>
        <p className="ov-fine">{active} layouts are in use in this browser. 2 were pre-approved by a labelled demo seed.</p>
      </div>
    </section>
  );
}
