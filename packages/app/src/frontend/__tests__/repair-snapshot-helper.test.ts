/** The "directory untouched" guard used by the repair CLI tests must actually detect writes. */
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshotDir } from "./repair-integration.helpers.js";

describe("snapshotDir (guard for 'recordings dir untouched')", () => {
  const fresh = () => {
    const d = mkdtempSync(join(tmpdir(), "snap-"));
    writeFileSync(join(d, "a.json"), "one");
    writeFileSync(join(d, "b.json"), "two");
    return d;
  };
  it("is stable when nothing changes", () => {
    const d = fresh();
    expect(snapshotDir(d)).toEqual(snapshotDir(d));
  });
  it("detects an added file", () => {
    const d = fresh();
    const before = snapshotDir(d);
    writeFileSync(join(d, "c.json"), "three");
    expect(snapshotDir(d)).not.toEqual(before);
  });
  it("detects a modified file (same name, one byte changed)", () => {
    const d = fresh();
    const before = snapshotDir(d);
    writeFileSync(join(d, "a.json"), "onE");
    expect(snapshotDir(d)).not.toEqual(before);
  });
  it("detects a deleted file", () => {
    const d = fresh();
    const before = snapshotDir(d);
    rmSync(join(d, "b.json"));
    expect(snapshotDir(d)).not.toEqual(before);
  });
});
