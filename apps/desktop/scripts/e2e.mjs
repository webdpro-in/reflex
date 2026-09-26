// End-to-end driver for the INSTALLED Reflex app (acceptance tests on a real machine).
//
//   node apps/desktop/scripts/e2e.mjs "Open Calculator and calculate 234 multiplied by 87" [--timeout 120] [--teach] [--think]
//
// Hands the task to the running Reflex exactly like a typed request (`Reflex --task=…`), then waits
// for its result in Reflex's own log (logs/results.jsonl) and prints it. Exit code 0 = completed.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const task = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--timeout");
if (!task) {
  console.error('usage: e2e.mjs "task" [--timeout seconds] [--teach] [--think] [--app /Applications/Reflex.app]');
  process.exit(2);
}
const timeoutSec = Number(args[args.indexOf("--timeout") + 1]) || 150;
const appPath = args.includes("--app") ? args[args.indexOf("--app") + 1] : "/Applications/Reflex.app";
const data =
  process.platform === "darwin" ? join(homedir(), "Library/Application Support/Reflex") : process.platform === "win32" ? join(process.env.APPDATA ?? "", "Reflex") : join(homedir(), ".config/Reflex");
const results = join(data, "logs", "results.jsonl");
const bin = process.platform === "darwin" ? join(appPath, "Contents/MacOS/Reflex") : appPath;

function running() {
  try {
    return execFileSync("pgrep", ["-f", bin], { encoding: "utf8" }).trim().length > 0;
  } catch {
    return false;
  }
}

if (!running()) {
  console.log("Starting Reflex…");
  if (process.platform === "darwin") execFileSync("open", ["-a", appPath]);
  else spawn(bin, [], { detached: true, stdio: "ignore" }).unref();
  const t0 = Date.now();
  while (!running() && Date.now() - t0 < 20_000) await new Promise((r) => setTimeout(r, 500));
  await new Promise((r) => setTimeout(r, 4000));
}

const before = existsSync(results) ? statSync(results).size : 0;
const extra = ["--teach", "--think"].filter((f) => args.includes(f));
const t0 = Date.now();
// A second launch forwards the task to the running instance and exits (single-instance lock).
const child = spawn(bin, [`--task=${task}`, ...extra], { stdio: "ignore" });
child.unref();
console.log(`→ ${task}`);

for (;;) {
  await new Promise((r) => setTimeout(r, 400));
  if (existsSync(results) && statSync(results).size > before) {
    const lines = readFileSync(results).subarray(before).toString("utf8").trim().split("\n");
    const r = JSON.parse(lines[lines.length - 1]);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`← ${r.status} in ${secs}s — ${r.answer ?? r.reason ?? ""}`);
    console.log(`  actions: ${r.actions}, decisions by level: ${JSON.stringify(r.levels)}${r.usedSkill ? `, used skill ${r.usedSkill}` : ""}${r.skillSaved ? `, saved skill ${r.skillSaved}` : ""}`);
    process.exit(r.status === "completed" ? 0 : 1);
  }
  if (Date.now() - t0 > timeoutSec * 1000) {
    console.log(`… no result after ${timeoutSec}s (Reflex may be waiting for your answer on screen)`);
    process.exit(3);
  }
}
