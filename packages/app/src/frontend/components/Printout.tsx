import { useEffect, useRef } from "react";
import type { ProcessingResult } from "@spoolgeist/core";
import { Ghost } from "./icons.js";
import { marginNote, quotedName } from "../verification.js";

interface Props {
  lines: readonly string[];
  result?: ProcessingResult | undefined;
  /** Show margin notes (values read, problems). Off for an unannotated sample. */
  annotate?: boolean;
  selected?: number | null;
  onSelect?: ((line: number) => void) | undefined;
  label: string;
  /** Lines at or beyond this index are drawn unmarked: used to replay decisions that already exist. */
  reveal?: number;
  /** Scroll the selected line into view when it changes (off on the overview, where selection is decorative). */
  follow?: boolean;
  /** Characters added to a line after it was printed: marked in place from `from` to the end. */
  added?: { line: number; from: number } | undefined;
}

function describe(r: ProcessingResult | undefined, i: number): string {
  const e = r?.lineAccountingSummary.lineBreakdown[i];
  if (!e) return "";
  const note = marginNote(r, i);
  if (e.classification === "extracted") return `read as ${note?.text ?? "a result"}`;
  if (e.classification === "ignored") return e.matchedKind === "header" ? "approved header" : e.matchedKind === "footer" ? "approved footer" : "approved fixed text";
  return note?.text ?? "not explained";
}

/** The printout on continuous-form paper, with a proof-reading margin. */
export function Printout({ lines, result: given, annotate = true, selected = null, onSelect, label, reveal = Infinity, follow = true, added }: Props) {
  // An unrecognised layout is not suspicious content: show it as plain paper, without ghosts.
  const result = given?.state === "layout-mismatch" ? undefined : given;
  const breakdown = result?.lineAccountingSummary.lineBreakdown;
  const selRef = useRef<HTMLLIElement>(null);
  const sel = result?.extractedValues.find((v) => v.provenance.lineNumber === selected);
  const absent = (result?.offendingLines ?? []).filter((o) => o.reason === "missing-measurement");

  useEffect(() => {
    if (!follow) return;
    selRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [selected]);

  return (
    <div className="paper" role="region" aria-label={label} tabIndex={0}>
      <ol style={{ ["--cols" as string]: String(Math.max(20, ...lines.map((l) => l.length))) }}>
        {lines.map((text, i) => {
          const pending = i >= reveal;
          const entry = pending ? undefined : breakdown?.[i];
          const cls = entry?.classification ?? "";
          const note = annotate && !pending ? marginNote(result, i) : null;
          const isSel = selected === i;
          const selectable = cls === "extracted" && !!onSelect;
          const review = note?.kind === "review";
          let body: React.ReactNode = text === "" ? " " : text;
          if (isSel && sel && sel.provenance.startOffset >= 0) {
            const { startOffset: a, endOffset: b } = sel.provenance;
            body = <>{text.slice(0, a)}<mark>{text.slice(a, b)}</mark>{text.slice(b)}</>;
          } else if (added && added.line === i && added.from < text.length) {
            body = <>{text.slice(0, added.from)}<mark className="added">{text.slice(added.from)}</mark></>;
          }
          const desc = describe(result, i);
          return (
            <li key={i} ref={isSel ? selRef : undefined} id={follow ? `line-${i + 1}` : undefined}
              className={`pl ${cls}${i === reveal ? " scan" : ""}${isSel ? " selected" : ""}${selectable ? " selectable" : ""}${review ? " is-review" : ""}`}
              onClick={selectable ? () => onSelect(i) : undefined}>
              <span className="sr-only">{`Line ${i + 1}${desc ? ", " + desc : ""}: ${text.trim() || "blank"}`}</span>
              <span className="n" aria-hidden="true">{i + 1}</span>
              <span className="m" aria-hidden="true">{cls === "unexplained" ? <Ghost /> : cls ? <i /> : null}</span>
              <span className="t" aria-hidden="true">{body}</span>
              {annotate && (
                <span className={`note${note ? " is-" + note.kind : ""}`} aria-hidden="true">{note?.text ?? ""}</span>
              )}
            </li>
          );
        })}
        {annotate && reveal >= lines.length && absent.map((o, k) => {
          const name = quotedName(o.detail) ?? "A required result";
          return (
            <li key={"absent" + k} className="pl absent unexplained">
              <span className="sr-only">{`Missing: ${name} was not found on any fully explained line`}</span>
              <span className="n is-absent" aria-hidden="true" />
              <span className="m" aria-hidden="true"><Ghost /></span>
              <span className="t" aria-hidden="true">no explained line for {name}</span>
              <span className="note is-problem" aria-hidden="true">Required result not verified</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Margin key">
      <span><i className="is-read" />Read as a result</span>
      <span><i className="is-fixed" />Approved fixed text</span>
      <span><Ghost />Not explained: blocks acceptance</span>
    </div>
  );
}
