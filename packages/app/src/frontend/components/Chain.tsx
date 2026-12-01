import type { Check } from "../verification.js";
import { IconCheck, IconCross, IconSkip, IconWarn } from "./icons.js";

const ICON = { pass: IconCheck, fail: IconCross, warn: IconWarn, skip: IconSkip } as const;
const TONE = { pass: "is-ok-fg", fail: "is-bad-fg", warn: "is-warn-fg", skip: "muted" } as const;
const WORD = { pass: "passed", fail: "failed", warn: "needs a decision", skip: "not checked" } as const;

/** The ordered checks the engine ran, and where it stopped. */
export function Chain({ checks, shown = Infinity }: { checks: readonly Check[]; shown?: number }) {
  return (
    <ol className="chain">
      {checks.map((c, i) => {
        if (i >= shown) return <li key={c.id} className="is-pending" aria-hidden="true"><span className="ci" /><span className="cl">{c.label}</span></li>;
        const I = ICON[c.state];
        return (
          <li key={c.id} className={`is-${c.state}`}>
            <span className={`ci ${TONE[c.state]}`}><I title={WORD[c.state]} /></span>
            <span className="cl">{c.label}</span>
            <span className="cd">{c.detail}</span>
          </li>
        );
      })}
    </ol>
  );
}
