/**
 * runRepair must have core accept `provider-invoked` BEFORE any provider call (ai-repair-loop task 9.1).
 * The limit cannot be reached through the real loop, so core's applyRepairEvent is wrapped to REFUSE
 * `provider-invoked` (throwing a real RepairError) while delegating everything else to the real core.
 */
import { describe, it, expect, vi } from "vitest";

const control = { refuse: false };

vi.mock("@spoolgeist/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@spoolgeist/core")>();
  return {
    ...actual,
    applyRepairEvent: (...args: Parameters<typeof actual.applyRepairEvent>) => {
      if (control.refuse && args[1].type === "provider-invoked") {
        throw new actual.RepairError("forced refusal: attempt limit reached");
      }
      return actual.applyRepairEvent(...args);
    },
  };
});

import { RepairError } from "@spoolgeist/core";
import { runRepair, type RepairDeps } from "../../../../../scripts/repair-draft.ts";

function deps(invoke: RepairDeps["invokeProvider"]): RepairDeps {
  return {
    providerInfo: { model: "live-model", live: true },
    invokeProvider: invoke,
    now: () => "2026-11-29T00:00:00.000Z",
    isCancelled: () => false,
    writeFile: () => {
      throw new Error("no writes");
    },
  };
}

describe("provider-invoked precedes the provider call", () => {
  it("when core refuses provider-invoked, invokeProvider is called zero times and the RepairError propagates", async () => {
    control.refuse = true;
    const spy = vi.fn(() => ({ ok: true as const, text: "{}" }));
    await expect(runRepair({ layout: "cbc" }, deps(spy))).rejects.toBeInstanceOf(RepairError);
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("control: with core accepting, the provider is called", async () => {
    control.refuse = false;
    const spy = vi.fn(() => ({ ok: false as const, errorText: "x" }));
    await runRepair({ layout: "cbc", maxAttempts: 1 }, deps(spy));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
