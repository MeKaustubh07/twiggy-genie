/**
 * Runs every sample intent in data/intents.json through Genie end to end and prints the
 * scorecard. Usage:  npm run eval            (uses the model if a key is set, else the rules)
 *                    npm run eval -- --rules (force the rule-based planner)
 *                    npm run eval -- --only 5,12 --verbose
 *                    npm run eval -- --pace 9000   (wait between cases: keeps a free-tier key inside its per-minute quota)
 * Reads model keys from .env.local. Always uses a throwaway in-memory database, so a
 * DATABASE_URL in that file is ignored: evals never write to the deployed database.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

delete process.env.DATABASE_URL;
process.env.PGLITE_DIR ??= "memory";
process.env.DAILY_CHAT_LIMIT ??= "100000";
const { loadIntents, runCase, summarise } = await import("../src/evals/run");

const args = process.argv.slice(2);
const brain = args.includes("--rules") ? "rules" : "auto";
const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1].split(",").map(Number)) : null;
const verbose = args.includes("--verbose");
const pace = args.includes("--pace") ? Number(args[args.indexOf("--pace") + 1]) || 0 : 0;
const cases = loadIntents().filter((c) => !only || only.has(c.id));

const results = [];
for (const c of cases) {
  if (pace > 0 && results.length > 0) await new Promise((resolve) => setTimeout(resolve, pace));
  const r = await runCase(c, brain);
  results.push(r);
  console.log(`${r.passed ? "PASS" : "FAIL"} #${String(r.id).padStart(2)} ${r.outcome.padEnd(20)} tools=${String(r.tool_calls).padStart(2)} turns=${r.turns} ${String(r.latency_ms).padStart(5)}ms  ${r.text}`);
  if (!r.passed || verbose) {
    for (const [k, ok] of Object.entries(r.checks)) if (!ok || verbose) console.log(`       ${ok ? "ok  " : "MISS"} ${k}`);
    for (const v of r.violations) console.log(`       VIOLATION ${v}`);
    for (const t of r.transcript) console.log(`       user: ${t.user}\n       genie: ${t.genie.replace(/\n+/g, " / ").slice(0, 400)}\n       tools: ${t.tools.join(" → ") || "none"}`);
  }
}
const summary = summarise(results);
console.log("\n" + JSON.stringify({ ...summary, failures: summary.failures.length }, null, 2));
if (!only) {
  const out = path.join(process.cwd(), "docs", "evals");
  mkdirSync(out, { recursive: true });
  const name = summary.planner.includes("rules") && !summary.planner.includes(":") ? "rules" : "model";
  writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ ran_at: new Date().toISOString(), summary, results }, null, 2));
  console.log(`saved docs/evals/${name}.json`);
}
process.exit(summary.failures.length === 0 && summary.constraint_violations === 0 ? 0 : 1);
