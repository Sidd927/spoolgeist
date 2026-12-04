/**
 * Recording privacy and secret hygiene (release hardening, item 6).
 *
 * Threats: (1) real report content reaching an EXTERNAL model or a TRACKED recording; (2) a secret stored in a
 * recording, session file or log; (3) a committed artifact that is not what it claims to be.
 * Fake secrets are built by concatenation so this file itself passes the repository secret scan below.
 */
import { describe, it, expect, vi } from "vitest";
import { spawnSync, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import {
  SyntheticDataError,
  assertSyntheticSample,
  createMockProvider,
  isValidModelName,
  redactSecrets,
  runRepair,
  secretValuesFromEnv,
} from "../../../../../scripts/repair-draft.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const T = "2026-12-02T00:00:00.000Z";
const FAKE_ANT = "sk-" + "ant-api03-" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";
const FAKE_AWS = "AKIA" + "ABCDEFGHIJKLMNOP";
const FAKE_GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const GOOD = LAYOUT_SAMPLES.cbc.lines;

describe("assertSyntheticSample: only labelled synthetic reports may be sent or recorded", () => {
  it.each(Object.entries(LAYOUT_SAMPLES))("accepts the shipped %s sample", (_id, s) => {
    expect(() => assertSyntheticSample(s.lines)).not.toThrow();
  });
  const mutate = (f: (l: string) => string) => GOOD.map(f);
  it.each([
    ["no synthetic label", mutate((l) => l.replace("** SYNTHETIC DATA **", ""))],
    ["no SYN- identifier anywhere", mutate((l) => l.replace(/SYN-\d+/g, "ID-00417"))],
    ["patient id field holds a non-SYN value", mutate((l) => l.replace("SYN-00417", "A1234567"))],
    ["e-mail address", [...GOOD, "CONTACT: jane.doe" + "@example.org"]],
    ["phone number", [...GOOD, "CALL 555-" + "867-5309 FOR RESULTS"]],
    ["social security number shape", [...GOOD, "SSN 123-" + "45-6789"]],
  ])("refuses: %s", (_name, lines) => {
    expect(() => assertSyntheticSample(lines)).toThrow(SyntheticDataError);
  });
  it("the error names problems by line number and never echoes line content (it may be logged)", () => {
    const SENTINEL = "ZZ-PRIVATE-NAME-SENTINEL";
    try {
      assertSyntheticSample([...GOOD.map((l) => l.replace("** SYNTHETIC DATA **", "")), "PATIENT ID : " + SENTINEL]);
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(SyntheticDataError);
      expect((e as Error).message).not.toContain(SENTINEL);
      expect((e as Error).message).toContain("Nothing was sent or written");
    }
  });
});

describe("runRepair refuses an unlabelled sample BEFORE any provider call, gate run or write", () => {
  it("a tampered sample (SYN- id replaced) stops the run with zero provider calls and zero writes", async () => {
    const original = LAYOUT_SAMPLES.cbc;
    const samples = LAYOUT_SAMPLES as unknown as Record<string, unknown>;
    samples.cbc = { ...original, lines: original.lines.map((l) => l.replace("SYN-00417", "A1234567")) };
    const invoke = vi.fn(() => ({ ok: true as const, text: "{}" }));
    const writes: string[] = [];
    try {
      await expect(
        runRepair(
          { layout: "cbc", outDir: "/tmp/never", record: true },
          { providerInfo: { model: "mock", live: false }, invokeProvider: invoke, now: () => T, isCancelled: () => false, writeFile: (p) => void writes.push(p) },
        ),
      ).rejects.toBeInstanceOf(SyntheticDataError);
    } finally {
      samples.cbc = original;
    }
    expect(invoke).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(LAYOUT_SAMPLES.cbc).toBe(original); // restored
  });
});

describe("redactSecrets", () => {
  it.each([
    ["an Anthropic-style key", `auth failed for ${FAKE_ANT} at host`],
    ["an AWS access key id", `key ${FAKE_AWS} rejected`],
    ["a GitHub token", `token ${FAKE_GH} expired`],
    ["a bearer token", "Authorization: Bearer " + "abcDEF123456xyz-._~+/="],
    ["a key=value assignment", "ANTHROPIC_API_KEY=" + "hunter2hunter2"],
    ["a private key block", "-----BEGIN RSA PRIVATE" + " KEY-----\nMIIEvQIBADANBg\n-----END RSA PRIVATE" + " KEY-----"],
  ])("scrubs %s", (_n, text) => {
    const out = redactSecrets(text);
    expect(out).toContain("[REDACTED]");
    for (const secret of [FAKE_ANT, FAKE_AWS, FAKE_GH, "hunter2hunter2", "abcDEF123456xyz", "MIIEvQIBADANBg"]) expect(out).not.toContain(secret);
  });
  it("scrubs the values of secret-named environment variables, wherever they appear", () => {
    const env = { ANTHROPIC_API_KEY: "plainvalue-without-a-known-shape", HOME: "/Users/x", SHORT_TOKEN: "abc", REPAIR_MODEL: "claude-sonnet-5-5" };
    const secrets = secretValuesFromEnv(env);
    expect(secrets).toEqual(["plainvalue-without-a-known-shape"]); // names look secret AND long enough; HOME and REPAIR_MODEL are not
    expect(redactSecrets("failed with plainvalue-without-a-known-shape in header", secrets)).toBe("failed with [REDACTED] in header");
  });
  it("leaves ordinary text, hashes and identifiers alone (no over-redaction of evidence)", () => {
    const hash = "d86d83a8369dba53d6ab9d2b11cffddb38aacd9a1cd81a2cc27e75477bc5eef9";
    const text = `task-long-identifier-1234567890 prompt ${hash} rule-cbc-v1 SYN-00417 exit code 1: provider timed out`;
    expect(redactSecrets(text)).toBe(text);
  });
  it("is idempotent", () => {
    const once = redactSecrets(`x ${FAKE_ANT} y`);
    expect(redactSecrets(once)).toBe(once);
  });
});

describe("a secret in provider error text never reaches a recording or the session", () => {
  it("runRepair: redacted before storing, bounded to 500 chars", async () => {
    const writes: Record<string, string> = {};
    const out = await runRepair(
      { layout: "cbc", maxAttempts: 1, outDir: "/o", record: true },
      {
        providerInfo: { model: "mock", live: false },
        invokeProvider: () => ({ ok: false, errorText: `HTTP 401 for ${FAKE_ANT} and ANTHROPIC_API_KEY=${"envsecretvalue99"} ` + "x".repeat(900) }),
        secretValues: ["envsecretvalue99"],
        now: () => T,
        isCancelled: () => false,
        writeFile: (p, t) => void (writes[p] = t),
      },
    );
    const everything = JSON.stringify(writes) + out.summaryText + (out.sessionFile?.text ?? "") + out.recordings.map((r) => r.text).join("");
    expect(everything).not.toContain(FAKE_ANT);
    expect(everything).not.toContain("envsecretvalue99");
    expect(everything).toContain("[REDACTED]");
  });

  it("the real CLI as a subprocess: a failing provider that prints a secret from its environment leaves no trace on disk or in stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "priv-"));
    const provider = join(dir, "leaky.sh");
    writeFileSync(provider, '#!/bin/sh\necho "auth failed: $ANTHROPIC_API_KEY and $SOME_PASSWORD" >&2\nexit 1\n');
    chmodSync(provider, 0o755);
    const secret = "leakcheck-" + "9f8e7d6c5b4a";
    const out = join(dir, "out");
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", provider, "--record", "--out-dir", out, "--max-attempts", "1"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, ANTHROPIC_API_KEY: secret, SOME_PASSWORD: "pw-" + secret },
    });
    expect(r.status).toBe(1); // the provider failed: exhausted, never a pass
    let disk = "";
    for (const f of readdirSync(out)) disk += readFileSync(join(out, f), "utf8");
    expect(disk.length).toBeGreaterThan(0);
    // Non-vacuous: the provider's stderr IS captured (exit status + excerpt), so redaction is what removed the secret.
    expect(disk).toContain("provider exit status 1");
    expect(disk).toContain("[REDACTED]");
    for (const where of [disk, r.stdout, r.stderr]) expect(where).not.toContain(secret);
  });
});

describe("provider failures keep their diagnostics (async execFile error shapes)", () => {
  const fail = (err: Record<string, unknown>) => createMockProvider("/x/provider", () => "", () => Promise.reject(Object.assign(new Error("failed"), err)));
  it("reports the exit status (err.code is the status for async execFile) and a bounded stderr excerpt", async () => {
    const r = await fail({ code: 7, stderr: "boom: " + "x".repeat(900) })("prompt");
    expect(r.ok).toBe(false);
    const t = (r as { errorText: string }).errorText;
    expect(t).toContain("provider exit status 7: boom");
    expect(t.length).toBeLessThanOrEqual("provider exit status 7: ".length + 300);
  });
  it("a timeout (killed) is reported as a timeout, a missing executable as not found, a signal as a signal", async () => {
    expect(((await fail({ killed: true, signal: "SIGTERM", code: null })("p")) as { errorText: string }).errorText).toBe("provider timed out");
    expect(((await fail({ code: "ENOENT" })("p")) as { errorText: string }).errorText).toBe("provider executable not found");
    expect(((await fail({ signal: "SIGSEGV", code: null })("p")) as { errorText: string }).errorText).toBe("provider signal SIGSEGV");
  });
  it("stderr is excerpted but, when the CLI stores it, runRepair redacts it first", async () => {
    const r = (await fail({ code: 1, stderr: "denied for " + FAKE_ANT })("p")) as { errorText: string };
    expect(r.errorText).toContain(FAKE_ANT.slice(0, 20)); // the provider layer reports faithfully
    expect(redactSecrets(r.errorText)).not.toContain(FAKE_ANT); // and the storage layer scrubs it
  });
});

describe("REPAIR_MODEL is validated before anything starts", () => {
  it.each(["claude-sonnet-5-5", "claude-3-5-sonnet-20241022", "org/model:v1.2", "a"])("accepts %j", (m) => expect(isValidModelName(m)).toBe(true));
  it.each(["", "-x", "--dangerously-skip", "has space", "semi;colon", "new\nline", "$(whoami)", "a".repeat(81)])("rejects %j", (m) => expect(isValidModelName(m)).toBe(false));
  it("the CLI exits 2 and names REPAIR_MODEL, independent of whether claude is installed", () => {
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--live"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, REPAIR_MODEL: "--evil" } });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("REPAIR_MODEL");
  });
});

describe("--record is announced", () => {
  it("prints a notice that the prompt and response are written into tracked files and must be reviewed", () => {
    const dir = mkdtempSync(join(tmpdir(), "rec-"));
    const canned = join(dir, "c.json");
    writeFileSync(canned, JSON.stringify([{ text: JSON.parse(readFileSync(join(ROOT, "packages/app/src/frontend/demo/recordings/cbc-attempt1.json"), "utf8")).responseText }]));
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", canned, "--record", "--out-dir", join(dir, "o")], { cwd: ROOT, encoding: "utf8" });
    expect(r.stdout).toContain("NOTE: --record writes the prompt and the model response");
    expect(r.stdout).toContain("review those files before committing");
  });
});

// ---------------------------------------------------------------------------------------------
// Committed artifacts: what is in the repository right now.
// ---------------------------------------------------------------------------------------------
const REC_DIR = join(ROOT, "packages/app/src/frontend/demo/recordings");
const FIX_DIR = join(ROOT, "packages/app/src/frontend/demo/fixtures");
const jsonFiles = [...readdirSync(REC_DIR).map((f) => join(REC_DIR, f)), ...readdirSync(FIX_DIR).map((f) => join(FIX_DIR, f))].filter((f) => f.endsWith(".json"));
const SECRET_SHAPES = [/\bsk-[A-Za-z0-9_-]{16,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/];
const PERSONAL = [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/, /\b\d{3}-\d{2}-\d{4}\b/];
const SAMPLE_LINES = new Set(Object.values(LAYOUT_SAMPLES).flatMap((s) => s.lines));

describe("committed recordings and fixtures", () => {
  it("there are recordings to check (the scan is not vacuous)", () => expect(jsonFiles.length).toBeGreaterThanOrEqual(6));
  it.each(jsonFiles.map((f) => [f.slice(ROOT.length), f]))("%s contains no secret shapes and no personal contact shapes", (_n, f) => {
    const text = readFileSync(f as string, "utf8");
    for (const p of [...SECRET_SHAPES, ...PERSONAL]) expect(text, String(p)).not.toMatch(p);
  });
  it("every report line embedded in a recorded prompt is one of the shipped synthetic sample lines", () => {
    let checked = 0;
    for (const f of jsonFiles) {
      const j = JSON.parse(readFileSync(f, "utf8")) as { prompt?: string | null };
      if (typeof j.prompt !== "string") continue;
      const numbered = j.prompt.split("\n").filter((l) => /^ {0,2}\d{1,3}\|/.test(l));
      for (const l of numbered) {
        expect(SAMPLE_LINES.has(l.replace(/^ {0,2}\d{1,3}\|/, "")), `${f.slice(ROOT.length)}: ${l}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });
  it("session files are payload-free: no prompt or response text, and no sample report line", () => {
    const sessions = jsonFiles.filter((f) => f.endsWith("-repair-session.json"));
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    for (const f of sessions) {
      const text = readFileSync(f, "utf8");
      const j = JSON.parse(text) as Record<string, unknown>;
      expect(Object.keys(j)).not.toContain("prompt");
      expect(Object.keys(j)).not.toContain("responseText");
      for (const l of SAMPLE_LINES) if (l.trim().length > 12) expect(text.includes(l), `${f}: ${l}`).toBe(false);
    }
  });
  it("provenance labels are accurate: the live recording says live, the fixture says it is not an AI response", () => {
    const live = JSON.parse(readFileSync(join(REC_DIR, "cbc-repair1.json"), "utf8")) as { via: string; aiModel: string };
    expect(live.via).toBe("live provider");
    expect(live.aiModel).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:/@-]+$/);
    const fx = JSON.parse(readFileSync(join(FIX_DIR, "cbc-broken-seed.json"), "utf8")) as { aiModel: string; via: string };
    expect(fx.aiModel).toContain("synthetic fixture");
    expect(fx.via.toLowerCase()).toContain("not an ai response");
  });
});

describe("the whole repository: no secret is tracked", () => {
  it("no tracked text file contains a secret shape, and no env or key file is tracked", () => {
    const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".example"))).toEqual([]);
    expect(files.filter((f) => /\.(pem|key|p12|pfx)$/.test(f))).toEqual([]);
    const textExt = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|txt|html|css|sh)$/;
    const hits: string[] = [];
    for (const f of files) {
      if (!textExt.test(f) || f === "package-lock.json") continue;
      let text: string;
      try {
        text = readFileSync(join(ROOT, f), "utf8");
      } catch {
        continue;
      }
      for (const p of SECRET_SHAPES) if (p.test(text)) hits.push(`${f}: ${p}`);
    }
    expect(hits).toEqual([]);
  });
  it(".gitignore keeps env files, capture spool and runtime data out of the repository", () => {
    const gi = readFileSync(join(ROOT, ".gitignore"), "utf8").split("\n").map((l) => l.trim());
    for (const entry of [".env", ".env.*", "spool/", "runtime/"]) expect(gi, entry).toContain(entry);
  });
});

// ---------------------------------------------------------------------------------------------
// Allowlist: committed demonstration artifacts are an EXPLICIT list, not "whatever is in the folder".
// Pattern matching is not a PII detector; the control for committed recordings is that every file is named here,
// is checked as synthetic (embedded report lines are shipped synthetic lines), and a new one needs a deliberate edit.
// ---------------------------------------------------------------------------------------------
describe("allowlist of committed demonstration artifacts", () => {
  it("demo/recordings holds exactly the reviewed files", () => {
    expect(readdirSync(REC_DIR).sort()).toEqual([
      "bmp-attempt1.json",
      "cbc-attempt1.json",
      "cbc-repair-session.json",
      "cbc-repair1.json",
      "lipid-attempt1.json",
    ]);
  });
  it("demo/fixtures holds exactly the reviewed files", () => {
    expect(readdirSync(FIX_DIR).sort()).toEqual(["cbc-broken-seed.json"]);
  });
});

describe("failures never print prompt or response contents", () => {
  const SENTINEL = "SENTINEL-MODEL-RESPONSE-TEXT-" + "7c1e";
  function run(canned: unknown) {
    const dir = mkdtempSync(join(tmpdir(), "noecho-"));
    const f = join(dir, "c.json");
    writeFileSync(f, JSON.stringify(canned));
    return spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", f, "--out-dir", join(dir, "o"), "--max-attempts", "2"], { cwd: ROOT, encoding: "utf8" });
  }
  it("a malformed model response is not echoed to stdout or stderr", () => {
    const r = run([{ text: `${SENTINEL} this is not a rule` }, { text: `{"layoutId": "${SENTINEL}"}` }]);
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).not.toContain(SENTINEL);
  });
  it("a provider error is reported by reason code, and sample report lines never appear in stdout/stderr", () => {
    const r = run([{ error: `boom ${SENTINEL}` }, { error: "again" }]);
    expect(r.status).toBe(1);
    const shown = r.stdout + r.stderr;
    expect(shown).not.toContain(SENTINEL);
    for (const l of LAYOUT_SAMPLES.cbc.lines) if (l.trim().length > 12) expect(shown.includes(l), l).toBe(false);
  });
  it("the review tool prints rule patterns (synthetic) but never the recording's prompt text", () => {
    const r = spawnSync("node", ["scripts/review-repair.ts", "packages/app/src/frontend/demo/recordings/cbc-repair1.json", "--review-only"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(0);
    const prompt = (JSON.parse(readFileSync(join(REC_DIR, "cbc-repair1.json"), "utf8")) as { prompt: string }).prompt;
    expect(r.stdout).not.toContain(prompt.slice(0, 80));
    for (const l of LAYOUT_SAMPLES.cbc.lines) if (/PATIENT ID/.test(l)) expect(r.stdout.includes(l)).toBe(false);
  });
});
