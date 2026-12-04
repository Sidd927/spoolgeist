/**
 * Honesty checks on user-facing copy (Claude Code, release audit 28 Nov 2026).
 * The build has no server and no live AI client (packages/app/src/server.ts is
 * a stub), so no screen may tell a judge that live drafting is available.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Ctx, type AppCtx } from "../context.js";
import { HowItWorks } from "../views/HowItWorks.js";
import { Overview } from "../views/Overview.js";
import { DemoStrip } from "../components/DemoStrip.js";
import { readFileSync } from "node:fs";
import { Teach } from "../views/Teach.js";
import { SAMPLE_JOBS, type Job } from "../jobs.js";
import { seedState } from "../state.js";

const NOW = "2026-11-28T12:00:00.000Z";

/** `null` means "no printout chosen", so the teach flow uses the synthetic lipid sample. */
function renderOnboard(lines: readonly string[] | null) {
  const job: Job | null = lines ? { id: "j1", title: "Pasted printout 1", source: "pasted", lines, createdAt: NOW } : null;
  const ctx: AppCtx = { state: seedState(), setState: () => {}, jobs: job ? [job, ...SAMPLE_JOBS] : SAMPLE_JOBS, addJob: () => {}, now: () => NOW };
  return renderToStaticMarkup(createElement(Ctx.Provider, { value: ctx }, createElement(Teach, { jobId: job?.id ?? null })));
}

describe("no claim of a live AI path that does not exist", () => {
  const promise = /local server|your own api key|own key/i;

  it("About says the demo replays recordings and does not promise live drafting", () => {
    const html = renderToStaticMarkup(createElement(HowItWorks));
    expect(html).toMatch(/recorded/);
    expect(html).not.toMatch(promise);
  });

  it("Onboard, for a printout with no recording, says live drafting is not in this build", () => {
    const html = renderOnboard(["SOME OTHER LAB SYSTEM   PANEL X", "FOO 1.0 mg/dL"]);
    expect(html).toMatch(/No recorded AI draft exists for this printout/);
    expect(html).toMatch(/Live AI drafting is not part of this build/);
    expect(html).not.toMatch(promise);
  });

  it("Onboard, for the lipid sample, describes the draft as a past, recorded call", () => {
    const lipid = renderOnboard(null);
    expect(lipid).toMatch(/was sent once to/);
    expect(lipid).toMatch(/replayed without any network call/);
    expect(lipid).not.toMatch(/Sends the exact prompt/);
  });
});

describe("overview: claims match what actually runs", () => {
  const ctx: AppCtx = { state: seedState(), setState: () => {}, jobs: SAMPLE_JOBS, addJob: () => {}, now: () => NOW };
  const html = renderToStaticMarkup(createElement(Ctx.Provider, { value: ctx }, createElement(Overview)));

  it("labels the AI draft as recorded and promises no live AI", () => {
    expect(html).toMatch(/replays that recorded response\. It makes no live AI calls/);
    expect(html).not.toMatch(/local server|your own api key|own key/i);
  });

  it("states the synthetic, not-a-medical-device status above the fold on every screen", () => {
    // The disclosure lives in one strip that App renders above <main> on every route (the footer is hidden in the workspace).
    const strip = renderToStaticMarkup(createElement(DemoStrip));
    expect(strip).toMatch(/Synthetic printouts only\./);
    expect(strip).toMatch(/Not a medical device\./);
    expect(strip).toMatch(/replayed with no live AI calls/);
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/<DemoStrip \/>\s*\n\s*<main/);
    // The overview's measured figures keep their own scope statement.
    expect(html).toMatch(/Not evidence about real printouts\./);
  });

  it("renders the tampered comparison by default: the search succeeds, Spoolgeist refuses", () => {
    expect(html).toMatch(/Reports success: 4 values/);
    expect(html).toMatch(/Refused: 1 line not explained/);
    expect(html).toMatch(/Values released/);
    expect(html).toMatch(/Only Spoolgeist noticed that line 9 changed\./);
  });

  it("counts gate checks honestly: structural and clean-sample checks are not called attacks", () => {
    expect(html).not.toMatch(/attacks handled/);
    expect(html).not.toMatch(/dozens of attacks/);
  });
});
