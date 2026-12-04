import { useEffect, useState } from "react";
import { go, href, useRoute } from "../router.js";
import { useApp } from "../context.js";
import { IconBack } from "../components/icons.js";

/**
 * The guided demo: five stops through the REAL workspace. It only explains
 * and navigates; every result on screen comes from the engine as usual.
 */
interface Stop { route: string; title: string; body: string; doThis: string }

const STOPS: Stop[] = [
  { route: "jobs/cbc-whisper", title: "A tampered printout is refused", body: "Two words were added to the hemoglobin line. A search-based extractor would still read 13.5. Spoolgeist refuses the printout, marks line 9 in the margin, and releases nothing.", doThis: "Look at line 9's margin note, then at “What was checked”." },
  { route: "jobs/cbc-clean", title: "A clean printout is accepted", body: "Every line matches the approved rule, so all four results are released, with zero AI calls.", doThis: "Select Hemoglobin under “Results released” to see the exact characters it came from." },
  { route: "jobs/lipid-unknown", title: "An unfamiliar layout reads nothing", body: "This lipid profile comes from a different lab system. No rule knows it, so nothing is read from it, and nothing is guessed.", doThis: "Press “Teach Spoolgeist this layout”." },
  { route: "layouts/new?job=lipid-unknown", title: "AI proposes. The gate and you decide.", body: "The AI's draft is a recorded real model response. The gate attacks it with dozens of tampered copies. Only then can you approve it, by name.", doThis: "Draft the rule. Before running the gate, type your name and mark the account number as a code, the date as a real date and the time as a real time. Then run the gate and approve it under the same name." },
  { route: "jobs/lipid-repeat", title: "The payoff: zero AI from now on", body: "The next patient's lipid printout is read by the rule you approved. No AI is involved, and every line is accounted for. If it still shows “Unknown layout”, finish the approval in the previous step.", doThis: "Finish here, or open Layouts and try “Simulate a careless edit”." },
];

const KEY = "spoolgeist.tour";
const EVENT = "spoolgeist-tour";

export function startTour(step = 0) {
  sessionStorage.setItem(KEY, String(step));
  window.dispatchEvent(new Event(EVENT));
  go(STOPS[step]!.route);
}

function readStep(): number | null {
  const v = sessionStorage.getItem(KEY);
  const n = v === null ? NaN : Number(v);
  return Number.isInteger(n) && n >= 0 && n < STOPS.length ? n : null;
}

export function Tour() {
  const { state } = useApp();
  const [step, setStep] = useState<number | null>(readStep);
  const [collapsed, setCollapsed] = useState(false);
  const page = useRoute().path[0] ?? "";
  // On the overview the panel would cover the duel's verdict: fold it to its chip until the reader opens it.
  useEffect(() => { if (page === "") setCollapsed(true); }, [page]);
  useEffect(() => {
    const on = () => { setStep(readStep()); setCollapsed(false); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    document.body.classList.toggle("has-tour", step !== null && !collapsed);
    return () => document.body.classList.remove("has-tour");
  }, [step, collapsed]);
  if (step === null) return null;
  const stop = STOPS[step]!;
  const lipidActive = state.records.some((r) => r.status === "active" && r.rule.layoutId === "lipid");
  const end = () => { sessionStorage.removeItem(KEY); setStep(null); };
  const to = (n: number) => { if (n >= STOPS.length) return end(); startTour(n); };
  const here = window.location.hash.replace(/^#\/?/, "").split("?")[0] === stop.route.split("?")[0];

  return (
    <aside className={`tour${collapsed ? " is-collapsed" : ""}`} aria-label="Guided demo">
      <div className="tour-head">
        <span className="tour-step">Guided demo, {step + 1} of {STOPS.length}</span>
        <div className="row" style={{ gap: 4 }}>
          <button className="btn btn-quiet btn-sm" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>{collapsed ? "Show" : "Hide"}</button>
          <button className="btn btn-quiet btn-sm" onClick={end}>End</button>
        </div>
      </div>
      {!collapsed && (
        <>
          <div className="tour-progress" aria-hidden="true">{STOPS.map((_, i) => <span key={i} className={i <= step ? "is-on" : ""} />)}</div>
          <h2 className="tour-title">{stop.title}</h2>
          <p className="tour-body">{stop.body}</p>
          <p className="tour-do"><strong>Try:</strong> {stop.doThis}</p>
          {step === 4 && !lipidActive && <p className="tour-warn">The lipid layout is not approved yet in this browser.</p>}
          <div className="tour-actions">
            {step > 0 ? <button className="btn btn-sm" onClick={() => to(step - 1)}><IconBack />Back</button> : <a className="btn btn-sm" href={href("")}>Overview</a>}
            {!here && <a className="btn btn-sm" href={href(stop.route)}>Go to this step</a>}
            <button className="btn btn-primary btn-sm" onClick={() => to(step + 1)}>{step === STOPS.length - 1 ? "Finish" : "Next"}</button>
          </div>
        </>
      )}
    </aside>
  );
}
