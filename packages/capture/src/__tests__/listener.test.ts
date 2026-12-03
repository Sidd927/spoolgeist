/**
 * Integration tests over real TCP sockets: a print job in, a verdict out.
 * Uses the committed examples (the app's seeded rules and synthetic printouts).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { connect, type AddressInfo, type Server } from "node:net";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { approve, approvedArtifactDigest, computeRuleHash, createDraft, declareFields, optionalCandidates, policyHash, recordValidation, runValidationGate, type FieldPolicy, type RuleRecord } from "@spoolgeist/core";
import { createSpoolListener, formatOutcome, usableRecords, type JobOutcome } from "../listener.js";

const root = new URL("../../../../", import.meta.url);
const rules = JSON.parse(readFileSync(new URL("examples/demo-rules.json", root), "utf8")).records;
const printout = (id: string) => readFileSync(new URL(`examples/printouts/${id}.txt`, root));

let server: Server;
let port = 0;
let spool = "";
const outcomes: JobOutcome[] = [];
const waiters: ((o: JobOutcome) => void)[] = [];

beforeAll(async () => {
  spool = mkdtempSync(join(tmpdir(), "spoolgeist-"));
  server = createSpoolListener({
    records: rules, spoolDir: spool, maxBytes: 4096, idleMs: 300,
    onJob: (o) => { outcomes.push(o); waiters.shift()?.(o); },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Send bytes as one print job; optionally keep the connection open (to test idle timeout). */
function print(bytes: Buffer, keepOpen = false): Promise<JobOutcome> {
  return new Promise((resolve, reject) => {
    waiters.push(resolve);
    const s = connect(port, "127.0.0.1", () => { s.write(bytes); if (!keepOpen) s.end(); });
    s.on("error", (e) => { if (!/ECONNRESET|EPIPE/.test(e.message)) reject(e); });
  });
}

describe("RAW/9100 capture", () => {
  it("accepts a clean CBC print job, with zero AI calls, and keeps the raw bytes under their hash", async () => {
    const bytes = printout("cbc-clean");
    const o = await print(bytes);
    expect(o.kind).toBe("processed");
    if (o.kind !== "processed") return;
    expect(o.result.state).toBe("accepted");
    expect(o.result.aiCallCount).toBe(0);
    expect(o.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(readFileSync(o.rawPath)).toEqual(bytes);
    expect(statSync(o.rawPath).mode & 0o777).toBe(0o600);
    expect(formatOutcome(o, rules)).toMatch(/ACCEPTED: all 15 lines explained/);
  });

  it("refuses the tampered job and names line 9", async () => {
    const o = await print(printout("cbc-whisper"));
    expect(o.kind === "processed" && o.result.state).toBe("refusal");
    expect(formatOutcome(o, rules)).toMatch(/REFUSED[\s\S]*line 9: unexplained[\s\S]*not verified: Hemoglobin/);
  });

  it("accepts a CRLF, right-padded job and reports the normalisation", async () => {
    const text = printout("cbc-clean").toString("utf8").split("\n").map((l) => (l ? l.padEnd(80) : l)).join("\r\n");
    const o = await print(Buffer.from(text, "utf8"));
    expect(o.kind === "processed" && o.result.state).toBe("accepted");
    expect(o.kind === "processed" && o.normalisation).toMatch(/line endings converted; trailing spaces removed/);
  });

  it("refuses a job cut off before its footer, and says the end is missing (D45)", async () => {
    const lines = printout("cbc-clean").toString("utf8").split("\n");
    const cut = Buffer.from(lines.slice(0, lines.length - 3).join("\n") + "\n");
    const o = await print(cut);
    expect(o.kind === "processed" && o.result.state).toBe("refusal");
    expect(formatOutcome(o, rules)).toMatch(/REFUSED: 0 of 13 lines not explained[\s\S]*missing: a required footer \(end-of-report\) line; the job may be cut off \(missing-structural-line\)/);
    expect(formatOutcome(o, rules).match(/missing: a required footer/g)).toHaveLength(1); // two footers missing, said once
  });

  it("reports an unknown layout (nothing read) for the lipid printout, which has no seeded rule", async () => {
    const o = await print(printout("lipid-unknown"));
    expect(o.kind === "processed" && o.result.state).toBe("layout-mismatch");
  });

  it("quarantines a job that is not valid UTF-8 instead of guessing its encoding", async () => {
    const o = await print(Buffer.from([0x48, 0x47, 0x42, 0xff, 0xfe, 0x0a]));
    expect(o).toMatchObject({ kind: "quarantined", reason: "not-utf8" });
  });

  it("quarantines an oversized job without processing it", async () => {
    const o = await print(Buffer.alloc(5000, 0x41));
    expect(o).toMatchObject({ kind: "quarantined", reason: "too-large" });
  });

  it("quarantines a job whose sender stops sending without closing", async () => {
    const o = await print(Buffer.from("COMPLETE BLOOD COUNT\n"), true);
    expect(o).toMatchObject({ kind: "quarantined", reason: "idle-timeout" });
  });

  it("refuses print-language escape codes rather than interpreting them", async () => {
    const bytes = Buffer.concat([Buffer.from("\u001bE"), printout("cbc-clean")]);
    const o = await print(bytes);
    expect(o.kind === "processed" && o.result.state).not.toBe("accepted");
  });

  it("ignores a rule record edited after approval", () => {
    const tampered = structuredClone(rules);
    tampered[0].rule.lineClassifications[0].lineMatchExpression = ".*";
    const { usable, rejected } = usableRecords(tampered, "2026-12-01T00:00:00.000Z");
    expect(usable.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(rejected[0]).toMatch(/rule-cbc-v1: storage-integrity-error/);
  });

  it("wrote every processed and quarantined job (with bytes) to the spool directory", () => {
    const files = readdirSync(spool);
    expect(files.filter((f) => f.endsWith(".prn")).length).toBeGreaterThanOrEqual(5);
    expect(files.some((f) => f.endsWith(".quarantined"))).toBe(true);
    expect(files.filter((f) => f.endsWith(".result.json")).length).toBeGreaterThanOrEqual(5);
  });
});

/* Hardening (Claude Code, 3 Dec 2026): one bad job or one bad record must not take the listener down. */
function rehash(rec: RuleRecord): RuleRecord {
  const h = computeRuleHash(rec.rule);
  return { ...rec, contentHash: h, approvalRecord: { ...rec.approvalRecord!, ruleContentHash: h } };
}
async function withListener(opts: Partial<Parameters<typeof createSpoolListener>[0]>, fn: (send: (b: Buffer, mode?: "close" | "open" | "trickle") => Promise<JobOutcome>, srv: Server) => Promise<void>) {
  const got: JobOutcome[] = [];
  const wait: ((o: JobOutcome) => void)[] = [];
  const srv = createSpoolListener({ records: rules, spoolDir: mkdtempSync(join(tmpdir(), "spoolgeist-")), idleMs: 300, ...opts, onJob: (o) => { got.push(o); wait.shift()?.(o); } });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const p = (srv.address() as AddressInfo).port;
  const send = (b: Buffer, mode: "close" | "open" | "trickle" = "close") => new Promise<JobOutcome>((resolve) => {
    wait.push(resolve);
    const s = connect(p, "127.0.0.1", () => {
      if (mode === "trickle") {
        let i = 0;
        const t = setInterval(() => { if (s.destroyed || i >= b.length) return clearInterval(t); s.write(b.subarray(i, i + 1)); i++; }, 40);
      } else {
        s.write(b);
        if (mode === "close") s.end();
      }
    });
    s.on("error", () => {});
  });
  try { await fn(send, srv); } finally { await new Promise<void>((r) => srv.close(() => r())); }
}

describe("RAW/9100 capture: failure isolation and limits", () => {
  it("a record whose extract lost its (?P<value>) group is rejected at load (D52), so it can never throw mid-job", () => {
    // Before D52 this approved, correctly hashed record loaded, and the engine threw RuleExpressionError on every
    // CBC job; the per-job try/catch below is what kept the listener alive. Now the record is not even used.
    const broken = structuredClone(rules) as RuleRecord[];
    const cbc = broken.find((r) => r.rule.layoutId === "cbc")!;
    const ex = cbc.rule.lineClassifications.find((c) => c.kind === "extract")! as { lineMatchExpression: string };
    ex.lineMatchExpression = ex.lineMatchExpression.replace("(?P<value>", "(");
    broken[broken.indexOf(cbc)] = rehash(cbc);
    const { usable, rejected } = usableRecords(broken, "2026-12-04T00:00:00.000Z");
    expect(usable.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(rejected.join(" ")).toMatch(/rule-cbc-v1/);
  });
  it("a job whose processing throws is quarantined, and the NEXT job is still processed", async () => {
    // Fault injection: the clock throws exactly once, while the first job is being stored. Without the per-job
    // try/catch (D48) that exception escaped the socket handler and could stop the listener.
    let calls = 0;
    const now = () => {
      calls++;
      if (calls === 2) throw new Error("injected storage fault");
      return "2026-12-04T00:00:00.000Z";
    };
    await withListener({ now }, async (send) => {
      const a = await send(printout("cbc-clean"));
      expect(a).toMatchObject({ kind: "quarantined", reason: "processing-error" });
      if (a.kind === "quarantined") expect(a.detail).toMatch(/injected storage fault/);
      const b = await send(printout("bmp-clean"));
      expect(b.kind === "processed" && b.result.state).toBe("accepted");
    });
  });
  it("a record whose pattern is not valid RE2 is rejected at load, even with a matching hash and approval", () => {
    const bad = structuredClone(rules) as RuleRecord[];
    bad[0]!.rule.lineClassifications[0]!.lineMatchExpression = "(unclosed";
    bad[0] = rehash(bad[0]!);
    const { usable, rejected } = usableRecords(bad, "2026-12-03T00:00:00.000Z");
    expect(usable.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(rejected[0]).toMatch(/rule-cbc-v1: rule does not parse/);
  });
  it("a record with fields the rule format does not allow is rejected at load", () => {
    const odd = structuredClone(rules) as (RuleRecord & { rule: Record<string, unknown> })[];
    odd[0]!.rule.surprise = "x";
    odd[0] = rehash(odd[0]!) as typeof odd[0];
    expect(usableRecords(odd, "2026-12-03T00:00:00.000Z").rejected[0]).toMatch(/fields or values the rule format does not allow/);
  });
  it("garbage records do not crash loading", () => {
    expect(() => usableRecords([null, {}, { status: "active" }] as unknown as RuleRecord[], "t")).not.toThrow();
  });
  it("a sender trickling bytes cannot hold a job open past the absolute deadline", async () => {
    await withListener({ idleMs: 5000, jobMs: 400 }, async (send) => {
      const o = await send(printout("cbc-clean"), "trickle");
      expect(o).toMatchObject({ kind: "quarantined", reason: "job-timeout" });
    });
  });
  it("caps concurrent connections", async () => {
    await withListener({ maxConnections: 2, idleMs: 2000 }, async (_send, srv) => {
      expect(srv.maxConnections).toBe(2);
      const open = [0, 1].map(() => connect((srv.address() as AddressInfo).port, "127.0.0.1"));
      await new Promise((r) => setTimeout(r, 100));
      const extra = connect((srv.address() as AddressInfo).port, "127.0.0.1");
      const closed = await new Promise<boolean>((r) => { extra.on("close", () => r(true)); extra.on("error", () => {}); setTimeout(() => r(false), 1500); });
      expect(closed).toBe(true);
      for (const s of open) s.destroy();
    });
  });
});

/* D59/D60 (Claude Code, 4 Dec 2026) over TCP: optionality is honoured only when a reviewer confirmed it, an absent
   confirmed item is reported, and an approval under other grammar/role versions is not loaded. */
describe("RAW/9100 capture: confirmed optionality and semantics versions", () => {
  const T = "2026-12-04T00:00:00.000Z";
  const base = rules.find((r: RuleRecord) => r.rule.layoutId === "cbc") as RuleRecord;
  const rule = { ...base.rule, lineClassifications: base.rule.lineClassifications.map((c) => (c.kind === "extract" && c.measurementId === "plt" ? { ...c, required: false } : c)) };
  const key = optionalCandidates(rule).find((c) => c.kind === "measurement")!.key;
  const clean = printout("cbc-clean").toString("utf8");
  const sample = clean.split("\n").filter((l, i, a) => i < a.length - 1 || l !== "");
  const noPlt = Buffer.from(clean.split("\n").filter((l) => !l.startsWith("PLATELETS")).join("\n"));
  function approvedWith(optional: string[]): RuleRecord {
    const d = declareFields(createDraft(rule, { kind: "recorded-ai" }, T), base.fieldDeclarations ?? {}, "TCP Reviewer", T, optional);
    const g = runValidationGate({ rule, sampleLines: sample, ranAt: T, fieldDeclarations: base.fieldDeclarations ?? {}, optionalConfirmed: optional });
    expect(g.passed).toBe(true);
    return approve(recordValidation(d, g, T), g, "TCP Reviewer", "s", T);
  }
  it("NOT confirmed: a job without the proposed-optional PLT line is refused", async () => {
    await withListener({ records: [approvedWith([])] }, async (send) => {
      const o = await send(noPlt);
      expect(o.kind === "processed" && o.result.state).toBe("refusal");
    });
  });
  it("CONFIRMED: the same job is accepted, and the output says PLT was absent", async () => {
    const recs = [approvedWith([key])];
    await withListener({ records: recs }, async (send) => {
      const o = await send(noPlt);
      expect(o.kind === "processed" && o.result.state).toBe("accepted");
      expect(formatOutcome(o, recs)).toMatch(/note: .*Platelets/i);
    });
  });
  it.each([
    ["another grammar version", (p: FieldPolicy) => { p.versions.grammar = "line-template/0"; }],
    ["another role-semantics version", (p: FieldPolicy) => { p.versions.roles = "line-roles/0"; }],
  ])("an approval under %s (consistently rehashed) is not loaded, with the reason", async (_n, mutate) => {
    const r = structuredClone(approvedWith([key]));
    mutate(r.approvalRecord!.fieldPolicy!);
    r.approvalRecord!.policyHash = policyHash(r.approvalRecord!.fieldPolicy!);
    r.approvalRecord!.artifactDigest = approvedArtifactDigest(r.contentHash, r.approvalRecord!.policyHash);
    expect(usableRecords([r], T)).toEqual({ usable: [], rejected: [`${r.rule.ruleId}: approval-predates-current-semantics`] });
    await withListener({ records: [r] }, async (send) => {
      const o = await send(printout("cbc-clean"));
      expect(o.kind === "processed" && o.result.state).toBe("layout-mismatch");
    });
  });
  it("an imported approval from before versions existed (the 59313bc shape) is not loaded", () => {
    const r = structuredClone(approvedWith([]));
    const p = r.approvalRecord!.fieldPolicy! as unknown as Record<string, unknown>;
    delete p.versions;
    delete p.optional;
    r.approvalRecord!.policyHash = policyHash(r.approvalRecord!.fieldPolicy!);
    delete r.approvalRecord!.artifactDigest;
    expect(usableRecords([r], T).rejected).toEqual([`${r.rule.ruleId}: approval-predates-current-semantics`]);
  });
  it("optionality added to a stored approval is tampering, not a re-review case", () => {
    const r = structuredClone(approvedWith([]));
    r.optionalConfirmed = [key];
    expect(usableRecords([r], T).rejected).toEqual([`${r.rule.ruleId}: storage-integrity-error`]);
  });
});
