#!/usr/bin/env node
/**
 * Apple ヘルスケアの書き出しを集計し、公開用の human.json を作る。
 *
 *   node scripts/aggregate-health.mjs ~/Downloads/export.zip
 *   node scripts/aggregate-health.mjs ~/Downloads/export/apple_health_export/export.xml
 *   node scripts/aggregate-health.mjs --sample     # 実データ未接続時のサンプル
 *
 * 設計上の約束:
 * - 生の記録はディスクに書かない。zip からは `unzip -p` で標準出力へ流し、そのまま行単位で解析する。
 * - 公開するのは「時間帯別の確率」と「直近24時間の状態」だけ。心拍・歩数・睡眠時間・日付別記録は出さない。
 * - 出力は contract.parseHumanFile で検証し、禁止キーが混じれば書き込み前に落とす。
 */
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseHealthDate, parseHumanFile } from "../src/lib/contract.mjs";
import { TIME_ZONE } from "../src/lib/uptime.mjs";

const EXPORT_XML_IN_ZIP = "apple_health_export/export.xml";
const SLEEP_TYPES = new Set([
  "HKCategoryTypeIdentifierSleepAnalysis",
]);
const SLEEP_VALUES = /^HKCategoryValueSleepAnalysis(Asleep|AsleepCore|AsleepDeep|AsleepREM)$/;
const STEP_TYPE = "HKQuantityTypeIdentifierStepCount";
const WALK_WORKOUT = /HKWorkoutActivityType(Walking|Hiking|Running)/;
/** 1時間を睡眠とみなす閾値・活動とみなす閾値 */
const SLEEP_HOUR_MS = 30 * 60_000;
const ACTIVE_STEPS = 300;
const ACTIVE_WORKOUT_MS = 10 * 60_000;
const OBSERVED_STEPS = 30;

/**
 * @typedef {{ startDate: string, endDate: string, value?: string }} HealthRecord
 */

/**
 * @param {string} line
 * @returns {{ kind: "sleep" | "steps" | "workout", start: string, end: string, amount: number } | null}
 */
export function parseHealthLine(line) {
  if (!line.includes("<Record") && !line.includes("<Workout")) return null;
  const attributes = readAttributes(line);
  const type = attributes.type ?? attributes.workoutActivityType ?? "";
  const startDate = attributes.startDate ?? "";
  const endDate = attributes.endDate ?? startDate;

  if (SLEEP_TYPES.has(type) && SLEEP_VALUES.test(attributes.value ?? "")) {
    return { kind: "sleep", start: startDate, end: endDate, amount: 0 };
  }
  if (type === STEP_TYPE) {
    const amount = Number(attributes.sum ?? attributes.value ?? 0);
    if (!Number.isFinite(amount)) return null;
    return { kind: "steps", start: startDate, end: endDate, amount };
  }
  if (WALK_WORKOUT.test(type)) {
    return { kind: "workout", start: startDate, end: endDate, amount: 0 };
  }
  return null;
}

/**
 * 属性を順序非依存で取り出す。export.xml は1レコード1行なので正規表現で足りる。
 * @param {string} line
 */
function readAttributes(line) {
  /** @type {Record<string, string>} */
  const attributes = {};
  const pattern = /([A-Za-z_][\w.]*)="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(line)) !== null) attributes[match[1]] = match[2];
  return attributes;
}

/**
 * 時刻文字列からローカル時刻の内訳を得る。Apple の書き出しは端末のローカル時刻＋オフセット。
 * @param {string} value 例 "2026-12-02 23:45:00 +0900"
 */
export function localHourOf(value) {
  const parsed = parseHealthDate(value);
  if (parsed === null) return null;
  const [year, month, day] = parsed.date.split("-").map(Number);
  const [hour, minute, second] = parsed.time.split(":").map(Number);
  const localMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return {
    epochMs: localMs - parsed.offsetMinutes * 60_000,
    localMs,
    day: parsed.date,
    hour,
  };
}

/**
 * 集計用の状態。
 */
export function createAccumulator() {
  return {
    /** @type {Map<string, { sleepMs: number, steps: number, walkMs: number }>} キー: "YYYY-MM-DD-HH" */
    buckets: new Map(),
    /** @type {Set<string>} */
    days: new Set(),
    records: 0,
  };
}

/**
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @param {{ kind: "sleep" | "steps" | "workout", start: string, end: string, amount: number }} record
 */
export function addRecord(accumulator, record) {
  const start = localHourOf(record.start);
  const end = localHourOf(record.end);
  if (start === null || end === null) return;
  accumulator.records += 1;

  if (record.kind === "steps") {
    const bucket = bucketFor(accumulator, start.day, start.hour);
    bucket.steps += record.amount;
    accumulator.days.add(start.day);
    return;
  }

  const totalMs = Math.max(0, end.localMs - start.localMs);
  let cursor = start.localMs;
  const stop = start.localMs + totalMs;
  while (cursor < stop) {
    const hourStart = Math.floor(cursor / 3_600_000) * 3_600_000;
    const hourEnd = hourStart + 3_600_000;
    const chunk = Math.min(hourEnd, stop) - cursor;
    const slot = localSlot(cursor);
    const bucket = bucketFor(accumulator, slot.day, slot.hour);
    if (record.kind === "sleep") bucket.sleepMs += chunk;
    else bucket.walkMs += chunk;
    accumulator.days.add(slot.day);
    cursor += chunk;
  }
}

/**
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @param {string} day
 * @param {number} hour
 */
function bucketFor(accumulator, day, hour) {
  const key = `${day}-${String(hour).padStart(2, "0")}`;
  const existing = accumulator.buckets.get(key);
  if (existing) return existing;
  const created = { sleepMs: 0, steps: 0, walkMs: 0 };
  accumulator.buckets.set(key, created);
  return created;
}

/**
 * ローカルミリ秒から日付と時刻を取り出す（UTC ゲッターでローカル時刻として読む）。
 * @param {number} localMs
 */
function localSlot(localMs) {
  const date = new Date(localMs);
  return {
    day: date.toISOString().slice(0, 10),
    hour: date.getUTCHours(),
  };
}

/**
 * 1時間ぶんの観測値から状態を決める。
 * @param {{ sleepMs: number, steps: number, walkMs: number } | undefined} bucket
 * @returns {{ state: import("../src/lib/contract.mjs").HumanState, confidence: number }}
 */
export function classifyBucket(bucket) {
  if (!bucket) return { state: "unknown", confidence: 0 };
  const observed = bucket.sleepMs > 0 || bucket.walkMs > 0 || bucket.steps >= OBSERVED_STEPS;
  if (!observed) return { state: "unknown", confidence: 0 };
  if (bucket.sleepMs >= SLEEP_HOUR_MS) {
    return { state: "asleep", confidence: round2(Math.min(0.99, 0.6 + (bucket.sleepMs / 3_600_000) * 0.39)) };
  }
  if (bucket.walkMs >= ACTIVE_WORKOUT_MS || bucket.steps >= ACTIVE_STEPS) {
    const evidence = Math.min(1, Math.max(bucket.steps / 900, bucket.walkMs / (45 * 60_000)));
    return { state: "active", confidence: round2(Math.min(0.96, 0.62 + evidence * 0.34)) };
  }
  return { state: "awake", confidence: 0.72 };
}

/**
 * @param {number} value
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * 集計結果を公開用ファイルへ変換する。
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @returns {unknown}
 */
export function finalize(accumulator) {
  const dayHours = new Map();
  for (const key of accumulator.buckets.keys()) {
    const day = key.slice(0, 10);
    const hour = Number(key.slice(11, 13));
    const set = dayHours.get(day) ?? new Set();
    set.add(hour);
    dayHours.set(day, set);
  }

  /** @type {import("../src/lib/contract.mjs").HourProfilePoint[]} */
  const hourProfile = [];
  for (let hour = 0; hour < 24; hour += 1) {
    let observed = 0;
    let asleep = 0;
    let active = 0;
    for (const [day, hours] of dayHours) {
      if (!hours.has(hour)) continue;
      const bucket = accumulator.buckets.get(`${day}-${String(hour).padStart(2, "0")}`);
      const { state } = classifyBucket(bucket);
      if (state === "unknown") continue;
      observed += 1;
      if (state === "asleep") asleep += 1;
      if (state === "active") active += 1;
    }
    const asleepRate = observed === 0 ? 0 : asleep / observed;
    const activeRate = observed === 0 ? 0 : active / observed;
    hourProfile.push({
      hour,
      observed,
      asleep: round2(asleepRate),
      active: round2(Math.min(activeRate, Math.max(0, 1 - asleepRate))),
    });
  }

  const keys = [...accumulator.buckets.keys()].sort();
  const lastKey = keys.at(-1) ?? null;
  const recent = [];
  if (lastKey !== null) {
    const lastLocalMs = Date.parse(`${lastKey.slice(0, 10)}T${lastKey.slice(11, 13)}:00:00Z`);
    for (let offset = 23; offset >= 0; offset -= 1) {
      const slot = localSlot(lastLocalMs - offset * 3_600_000);
      const bucket = accumulator.buckets.get(`${slot.day}-${String(slot.hour).padStart(2, "0")}`);
      const { state, confidence } = classifyBucket(bucket);
      recent.push({ local_hour: slot.hour, state, confidence });
    }
  }
  while (recent.length < 24) recent.unshift({ local_hour: 0, state: "unknown", confidence: 0 });

  const days = [...accumulator.days].sort();
  const first = days.at(0) ?? "1970-01-01";
  const last = days.at(-1) ?? "1970-01-01";

  return {
    version: 1,
    provenance: "health-export",
    generated_at: new Date().toISOString(),
    coverage: { days: days.length, from: first, to: last },
    hour_profile: hourProfile,
    recent_24h: recent.slice(-24),
    withheld: WITHHELD,
  };
}

const WITHHELD = [
  "心拍・HRV・血中酸素などの生理指標",
  "歩数・移動距離・消費カロリーの生値",
  "日付ごとの睡眠時間や起床時刻",
  "位置情報・訪問履歴・端末識別子",
];

/**
 * サンプル（実データ未接続時）。UI の検証用で、実測ではないことが provenance に残る。
 * @returns {unknown}
 */
export function sampleFile() {
  const sleepHours = new Set([0, 1, 2, 3, 4, 5, 6]);
  const walkHours = new Set([7, 16]);
  const profile = Array.from({ length: 24 }, (_, hour) => {
    const asleep = sleepHours.has(hour) ? 0.9 : 0.02;
    const active = walkHours.has(hour) ? 0.55 : 0.12;
    return { hour, observed: 84, asleep, active: round2(Math.min(active, 1 - asleep)) };
  });
  const today = new Date();
  const to = `${today.toISOString().slice(0, 10)}`;
  const from = new Date(today.getTime() - 83 * 86_400_000).toISOString().slice(0, 10);
  const recent = Array.from({ length: 24 }, (_, index) => {
    const localHour = index;
    if (sleepHours.has(localHour)) return { local_hour: localHour, state: "asleep", confidence: 0.94 };
    if (walkHours.has(localHour)) return { local_hour: localHour, state: "active", confidence: 0.78 };
    return { local_hour: localHour, state: "awake", confidence: 0.72 };
  });
  return {
    version: 1,
    provenance: "sample-timetable",
    generated_at: new Date().toISOString(),
    coverage: { days: 84, from, to },
    hour_profile: profile,
    recent_24h: recent,
    withheld: WITHHELD,
  };
}

/** @param {string} path */
async function openExportXml(path) {
  if (path.endsWith(".zip")) {
    await access(path);
    const child = spawn("unzip", ["-p", path, EXPORT_XML_IN_ZIP], { stdio: ["ignore", "pipe", "pipe"] });
    child.stderr.resume();
    return child.stdout;
  }
  await access(path);
  return createReadStream(path, "utf8");
}

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const out = outIndex >= 0 ? args[outIndex + 1] : new URL("../data/human.json", import.meta.url).pathname;
  const input = args.find((arg, index) => !arg.startsWith("--") && index !== outIndex + 1);

  let raw;
  if (args.includes("--sample") || input === undefined) {
    raw = sampleFile();
    console.log("sample timetable selected (provenance=sample-timetable)");
  } else {
    const accumulator = createAccumulator();
    const stream = await openExportXml(input);
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of lines) {
      const record = parseHealthLine(line);
      if (record !== null) addRecord(accumulator, record);
    }
    raw = finalize(accumulator);
    console.log(`export parsed: ${accumulator.records} relevant records, ${accumulator.buckets.size} hour buckets, ${accumulator.days.size} days`);
  }

  // 契約検証（禁止キー混入・形式違反はここで停止する）
  const human = parseHumanFile(raw);
  await writeFile(out, `${JSON.stringify(human, null, 2)}\n`, "utf8");
  console.log(`wrote ${out} (timezone for display: ${TIME_ZONE})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
