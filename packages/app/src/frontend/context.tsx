import { createContext, useContext } from "react";
import type { AppState } from "./state.js";
import type { Job } from "./jobs.js";

export interface AppCtx {
  state: AppState;
  setState: (s: AppState) => void;
  /** Sample jobs followed by this browser's pasted and edited jobs (newest first). */
  jobs: readonly Job[];
  addJob: (j: Job) => void;
  now: () => string;
}

export const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("no app context");
  return c;
}
