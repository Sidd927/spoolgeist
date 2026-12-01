import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ctx, type AppCtx } from "./context.js";
import { loadState, saveState, type AppState } from "./state.js";
import { SAMPLE_JOBS, loadUserJobs, saveUserJobs, type Job } from "./jobs.js";
import { href, useRoute } from "./router.js";
import { IconInfo, IconMoon, IconSun, Mark } from "./components/icons.js";
import { Desk } from "./views/Desk.js";
import { Teach } from "./views/Teach.js";
import { Layouts } from "./views/Layouts.js";
import { Evidence } from "./views/Evidence.js";
import { HowItWorks } from "./views/HowItWorks.js";
import { Overview } from "./views/Overview.js";
import { Tour } from "./views/Tour.js";

const now = () => new Date().toISOString();
const storage = typeof window !== "undefined" ? window.localStorage : undefined;
type Theme = "light" | "dark";

function initialTheme(): Theme {
  const saved = storage?.getItem("spoolgeist.theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const route = useRoute();
  const [state, setStateRaw] = useState<AppState>(() => loadState(storage, now()));
  const [userJobs, setUserJobs] = useState<Job[]>(() => loadUserJobs(storage));
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const mainRef = useRef<HTMLElement>(null);

  const setState = useCallback((s: AppState) => {
    setStateRaw(s);
    saveState(storage, s);
  }, []);
  const addJob = useCallback((j: Job) => {
    setUserJobs((prev) => {
      const next = [j, ...prev];
      saveUserJobs(storage, next);
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const [page = ""] = route.path;
  // Move focus to the new page's main region on navigation (not on first load).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [page, route.path[1]]);

  const jobs = useMemo(() => [...userJobs, ...SAMPLE_JOBS], [userJobs]);
  const ctx: AppCtx = useMemo(() => ({ state, setState, jobs, addJob, now }), [state, setState, jobs, addJob]);

  let view: React.ReactNode;
  if (page === "layouts" && route.path[1] === "new") view = <Teach jobId={route.query.get("job")} />;
  else if (page === "layouts") view = <Layouts layoutId={route.path[1] ?? null} />;
  else if (page === "evidence") view = <Evidence runId={route.path[1] ?? ""} />;
  else if (page === "how-it-works") view = <HowItWorks />;
  else if (page === "queue" || page === "jobs") view = <Desk jobId={page === "jobs" ? (route.path[1] ?? null) : null} />;
  else view = <Overview />;

  const nav: [string, string, boolean][] = [
    ["", "Overview", page === ""],
    ["queue", "Workspace", page === "queue" || page === "jobs"],
    ["layouts", "Layouts", page === "layouts" || page === "evidence"],
    ["how-it-works", "How it works", page === "how-it-works"],
  ];

  return (
    <Ctx.Provider value={ctx}>
      {/* The app routes on the URL hash, so a plain "#main" link would change the route. Move focus instead. */}
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <header className="appbar">
        <a className="brand" href={href("")}><Mark /><span>Spoolgeist</span></a>
        <nav className="mainnav" aria-label="Main">
          {nav.map(([p, label, current]) => (
            <a key={label} href={href(p)} aria-current={current ? "page" : undefined}>{label}</a>
          ))}
        </nav>
        <span className="spacer" />
        <button className="btn btn-quiet btn-sm theme-switch" onClick={() => { const t = theme === "dark" ? "light" : "dark"; setTheme(t); storage?.setItem("spoolgeist.theme", t); }}
          aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}>
          {theme === "dark" ? <IconSun /> : <IconMoon />}<span className="tl">{theme === "dark" ? "Light" : "Dark"}</span>
        </button>
      </header>
      <aside className="demo-strip" aria-label="About this demo">
        <IconInfo />
        <p><strong>Demo workspace.</strong> Synthetic printouts only. AI drafts are recorded real model responses, replayed with no live AI calls. Everything runs in your browser.</p>
      </aside>
      <main id="main" ref={mainRef} tabIndex={-1} style={{ outline: "none" }}>{view}</main>
      <Tour />
      {page !== "queue" && page !== "jobs" && (
        <footer className="footer">
          <span>Spoolgeist, a Kiroween 2026 prototype. Not a medical device.</span>
          <a href="https://github.com/Sidd927/spoolgeist">Source on GitHub</a>
          <span>MIT licence</span>
        </footer>
      )}
    </Ctx.Provider>
  );
}
