/**
 * One-command REPLAY of the recorded live AI repair. No model is called and nothing is written into the repository.
 *
 * Usage: npm run repair:demo        (builds core first)
 *
 * It feeds the committed live response (packages/app/src/frontend/demo/recordings/cbc-repair1.json) back through the
 * real CLI and the complete validation gate, so anyone can see what a human approver would be shown, without a
 * `claude` CLI, an API key, or a clone ritual. Output goes to a temporary directory.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rec = JSON.parse(readFileSync(path.join(root, "packages/app/src/frontend/demo/recordings/cbc-repair1.json"), "utf8"));
const dir = mkdtempSync(path.join(tmpdir(), "spoolgeist-repair-demo-"));
const canned = path.join(dir, "canned.json");
writeFileSync(canned, JSON.stringify([{ text: rec.responseText }]));

console.log(
  `REPLAY of a recorded live repair (captured ${rec.capturedAt}, model ${rec.aiModel}).\n` +
    "The model is NOT called now. The recorded response is checked again by the real complete validation gate.\n" +
    "Reading the lines below: the CLI calls its replay mechanism a \"mock provider\". That is only the name of the mechanism.\n" +
    "The response being replayed is the recorded output of the real model above, not an invented one.\n" +
    `Temporary output: ${dir}\n`,
);
const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", canned, "--out-dir", path.join(dir, "out")], { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
