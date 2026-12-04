/**
 * jobs.ts — the print queue. A job is a captured printout and is IMMUTABLE:
 * editing creates a new job that records its parent, the way a real system
 * keeps captured data unaltered. Sample jobs are the synthetic demo printouts;
 * pasted and edited jobs live in this browser only. (Claude Code, 1 Dec 2026.)
 */
import { DEMO_REPORTS } from "./demo/samples.js";

export interface Job {
  id: string;
  title: string;
  source: "sample" | "pasted" | "edited";
  lines: readonly string[];
  /** For samples: one-line description of the scenario. */
  note?: string;
  /** For edited jobs: the job it was copied from. */
  parentId?: string;
  createdAt: string;
  /** What ingestion normalisation changed, if anything (shown with the job). */
  ingestNote?: string;
}

/** Short queue titles; the scenario description is the job's note. */
const TITLES: Record<string, string> = {
  "cbc-clean": "CBC, patient SYN-00417",
  "cbc-whisper": "CBC, text added to a result",
  "cbc-extra-line": "CBC, extra result line",
  "cbc-unit": "CBC, unit changed",
  "cbc-truncated": "CBC, platelets missing",
  "cbc-implausible": "CBC, implausible hemoglobin",
  "bmp-clean": "BMP, patient SYN-00932",
  "lipid-unknown": "Lipid profile, SYN-77120",
  "lipid-repeat": "Lipid profile, SYN-77388",
};

export const SAMPLE_JOBS: readonly Job[] = DEMO_REPORTS.map((d) => ({
  id: d.id,
  title: TITLES[d.id] ?? d.title.replace(" · ", ": "),
  source: "sample",
  lines: d.lines,
  note: d.blurb,
  createdAt: "2026-11-28T00:00:00.000Z",
}));

const KEY = "spoolgeist.jobs.v1";
const MAX_USER_JOBS = 30;

export function loadUserJobs(storage: Pick<Storage, "getItem"> | undefined): Job[] {
  try {
    const raw = storage?.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (j): j is Job =>
        typeof j === "object" && j !== null && typeof j.id === "string" && typeof j.title === "string" &&
        Array.isArray(j.lines) && j.lines.every((l: unknown) => typeof l === "string") && (j.source === "pasted" || j.source === "edited"),
    );
  } catch {
    return [];
  }
}

export function saveUserJobs(storage: Pick<Storage, "setItem"> | undefined, jobs: readonly Job[]) {
  try {
    storage?.setItem(KEY, JSON.stringify(jobs.slice(0, MAX_USER_JOBS)));
  } catch {
    /* storage unavailable: jobs live for this tab only */
  }
}

export function newJob(lines: readonly string[], now: string, existing: readonly Job[], parent?: Job, ingestNote?: string | null): Job {
  const n = existing.filter((j) => j.source !== "sample").length + 1;
  const base = { id: `job-${Date.parse(now).toString(36)}-${n}`, lines, createdAt: now, ...(ingestNote ? { ingestNote } : {}) };
  return parent
    ? { ...base, source: "edited", title: `${parent.title.replace(/ \(edited.*\)$/, "")} (edited)`, parentId: parent.id }
    : { ...base, source: "pasted", title: `Pasted printout ${n}` };
}

export function sameLines(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((l, i) => l === b[i]);
}
