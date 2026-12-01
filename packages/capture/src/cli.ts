#!/usr/bin/env node
/**
 * spoolgeist-capture: listen for RAW (port 9100) print jobs and check each one
 * with approved rules exported from the Spoolgeist app. Synthetic data only.
 *
 *   node packages/capture/dist/cli.js --rules examples/demo-rules.json [--port 9100] [--host 127.0.0.1] [--spool ./spool]
 *   printf '...' | nc 127.0.0.1 9100          # send a job
 */
import { readFileSync } from "node:fs";
import type { RuleRecord } from "@spoolgeist/core";
import { createSpoolListener, formatOutcome, usableRecords } from "./listener.js";

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const rulesPath = arg("rules");
if (!rulesPath) {
  console.error("usage: spoolgeist-capture --rules <rules.json> [--port 9100] [--host 127.0.0.1] [--spool ./spool]");
  process.exit(2);
}
const parsed = JSON.parse(readFileSync(rulesPath, "utf8")) as { records?: RuleRecord[] };
const records = Array.isArray(parsed.records) ? parsed.records : [];
const port = Number(arg("port", "9100"));
const host = arg("host", "127.0.0.1")!;
const spoolDir = arg("spool", "./spool")!;
const { usable, rejected } = usableRecords(records, new Date().toISOString());
for (const r of rejected) console.error(`ignored (integrity): ${r}`);
if (usable.length === 0) console.error("warning: no active rule verifies; every job will be an unknown layout");

const server = createSpoolListener({ records, spoolDir, onJob: (o) => console.log(formatOutcome(o, usable) + "\n") });
server.listen(port, host, () => {
  console.log(`Spoolgeist capture listening on ${host}:${port} (RAW/AppSocket). ${usable.length} approved rule(s): ${usable.map((r) => r.rule.layoutName).join("; ")}`);
  console.log(`Jobs are kept in ${spoolDir}. No AI is used. Synthetic data only.\n`);
});
