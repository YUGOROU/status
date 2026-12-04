#!/usr/bin/env node
/**
 * 監視対象へ実際にリクエストを送り、結果を data/probes.json へ追記する。
 *
 * 失敗は「記録すべき事実」なので、全滅しても exit 0 で終わる（CI を止めない）。
 * 書き込み自体に失敗したときだけ異常終了する。
 *
 *   node scripts/probe.mjs            # 実測して追記
 *   node scripts/probe.mjs --dry-run  # 実測して表示のみ
 */
import { readFile, writeFile } from "node:fs/promises";
import { MONITOR, compactChecks } from "../src/lib/uptime.mjs";
import { TARGETS } from "../src/data/targets.mjs";

const PROBES_PATH = new URL("../data/probes.json", import.meta.url);
const TIMEOUT_MS = 25_000;
const dryRun = process.argv.includes("--dry-run");

/** @returns {Promise<{ version: number, interval_minutes: number, checks: import("../src/lib/contract.mjs").ProbeCheck[] }>} */
async function readProbes() {
  try {
    const raw = JSON.parse(await readFile(PROBES_PATH, "utf8"));
    return { version: 1, interval_minutes: raw.interval_minutes ?? MONITOR.intervalMinutes, checks: raw.checks ?? [] };
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      return { version: 1, interval_minutes: MONITOR.intervalMinutes, checks: [] };
    }
    throw error;
  }
}

/**
 * @param {import("../src/data/targets.mjs").Target} target
 * @returns {Promise<import("../src/lib/contract.mjs").ProbeCheck>}
 */
async function probe(target) {
  const startedAt = performance.now();
  const at = new Date().toISOString();
  try {
    const response = await fetch(target.probe, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "yugoito-status-probe/1.0 (+https://status.yugoito.dev)" },
    });
    const ms = Math.round(performance.now() - startedAt);
    const body = await response.text();
    let detail = `${response.status}`;
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object" && "ok" in parsed) {
        detail = `ok=${parsed.ok}${"public_documents" in parsed ? ` documents=${parsed.public_documents}` : ""}`;
      }
    } catch {
      // HTML などはそのまま。本文は保存しない。
      detail = `${response.status} ${response.headers.get("content-type") ?? "unknown"}`;
    }
    return { target: target.id, at, ok: response.ok, status: response.status, ms, detail };
  } catch (error) {
    const ms = Math.round(performance.now() - startedAt);
    const name = error instanceof Error ? error.name : "Error";
    return { target: target.id, at, ok: false, status: null, ms, detail: `error=${name}` };
  }
}

async function main() {
  const probes = await readProbes();
  const now = Date.now();
  const cutoff = now - MONITOR.retentionDays * 86_400_000;

  const results = await Promise.all(TARGETS.map((target) => probe(target)));
  const checks = compactChecks(
    [...probes.checks, ...results]
      .filter((check) => Date.parse(check.at) >= cutoff)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    { now: new Date(now), rawDays: MONITOR.rawDays },
  );

  for (const check of results) {
    const state = check.ok ? "up" : "down";
    console.log(`${check.target}\t${state}\t${check.status ?? "-"}\t${check.ms}ms\t${check.detail ?? ""}`);
  }

  if (dryRun) {
    console.log(`dry-run: ${checks.length} checks would be kept`);
    return;
  }

  await writeFile(
    PROBES_PATH,
    `${JSON.stringify({ version: 1, interval_minutes: MONITOR.intervalMinutes, checks }, null, 2)}\n`,
    "utf8",
  );
  console.log(
    `probes.json updated (${checks.length} checks kept, ${MONITOR.retentionDays}d retention, ` +
      `${MONITOR.rawDays}d raw / ${MONITOR.intervalMinutes}min)`,
  );
}

await main();
