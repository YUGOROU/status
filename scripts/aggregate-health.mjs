#!/usr/bin/env node
/**
 * Apple ヘルスケアの書き出しから「平均的な睡眠スケジュール」だけを集計し、human.json を作る。
 *
 *   node scripts/aggregate-health.mjs ~/Downloads/export.zip
 *   node scripts/aggregate-health.mjs ~/Downloads/export/apple_health_export/export.xml
 *   node scripts/aggregate-health.mjs --sample     # 実データ未接続時のサンプル
 *
 * 設計上の約束:
 * - 生の記録はディスクに書かない。zip からは `unzip -p` で標準出力へ流し、そのまま行単位で解析する。
 * - 睡眠記録以外は読まない。歩数・心拍・ワークアウトはパース段階で捨てる（行動を推定しないため）。
 * - 出力は睡眠時間帯の平均と時間帯ごとの睡眠確率だけ。日付別の記録や睡眠時間の生値は出さない。
 * - 書き込み前に contract.parseHumanFile で検証し、禁止キーが混じれば落とす。
 */
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseHealthDate, parseHumanFile } from "../src/lib/contract.mjs";

const EXPORT_XML_IN_ZIP = "apple_health_export/export.xml";
const SLEEP_TYPE = "HKCategoryTypeIdentifierSleepAnalysis";
const SLEEP_VALUES = /^HKCategoryValueSleepAnalysis(Asleep|AsleepCore|AsleepDeep|AsleepREM)$/;
/** 昼寝や断片をスケジュールから除くための下限（この長さ未満の夜は集計しない） */
const MIN_NIGHT_MS = 3 * 3_600_000;
/** 平均時刻の丸め幅（分） */
const CLOCK_ROUNDING = 5;
/** 同じ睡眠として連結する間隔の上限（分）。これより空いたら別の睡眠とみなす */
const MERGE_GAP_MINUTES = 90;
/** スケジュール帯の分解能（分）。バーの本数は 1440 / SLOT_MINUTES 本 */
const SLOT_MINUTES = 15;
const SLOT_COUNT = 1440 / SLOT_MINUTES;

/**
 * @typedef {{ start: string, end: string }} SleepRecord
 * @typedef {{ epochMs: number, localMs: number, day: string, hour: number, minute: number }} LocalSlot
 */

/**
 * @param {string} line
 * @returns {SleepRecord | null} 睡眠記録以外は null
 */
export function parseHealthLine(line) {
  if (!line.includes("<Record")) return null;
  const attributes = readAttributes(line);
  if (attributes.type !== SLEEP_TYPE) return null;
  if (!SLEEP_VALUES.test(attributes.value ?? "")) return null;
  const startDate = attributes.startDate ?? "";
  const endDate = attributes.endDate ?? startDate;
  if (parseHealthDate(startDate) === null || parseHealthDate(endDate) === null) return null;
  return { start: startDate, end: endDate };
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
 * 時刻文字列からローカル時刻の内訳を得る（端末のローカル時刻＋オフセットをそのまま使う）。
 * @param {string} value 例 "2026-12-02 23:45:00 +0900"
 * @returns {LocalSlot | null}
 */
export function localSlotOf(value) {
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
    minute,
  };
}

export function createAccumulator() {
  return {
    /** @type {LocalSlot[]} 睡眠区間の開始 */
    starts: [],
    /** @type {LocalSlot[]} 睡眠区間の終了 */
    ends: [],
    records: 0,
  };
}

/**
 * 睡眠区間を1件登録する。連結は clusterNights が行う。
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @param {SleepRecord} record
 */
export function addSleepRecord(accumulator, record) {
  const start = localSlotOf(record.start);
  const end = localSlotOf(record.end);
  if (start === null || end === null) return;
  if (end.epochMs <= start.epochMs) return;
  accumulator.records += 1;
  accumulator.starts.push(start);
  accumulator.ends.push(end);
}

/**
 * 近接する睡眠区間を1つの「眠り」にまとめる。昼寝が夜の睡眠に混ざらないよう、
 * 90分以上空いた区間は別の眠りとして扱う。
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @returns {{ startMinute: number, endMinute: number, startMs: number, endMs: number, startLocalMs: number, endLocalMs: number, hours: Set<number> }[]}
 */
export function clusterNights(accumulator) {
  const records = accumulator.starts.map((start, index) => ({ start, end: accumulator.ends[index] }));
  records.sort((a, b) => a.start.epochMs - b.start.epochMs);

  /** @type {{ startMinute: number, endMinute: number, startMs: number, endMs: number, startLocalMs: number, endLocalMs: number, hours: Set<number> }[]} */
  const clusters = [];
  for (const record of records) {
    const current = clusters.at(-1);
    const gap = current ? record.start.epochMs - current.endMs : Number.POSITIVE_INFINITY;
    if (current && gap <= MERGE_GAP_MINUTES * 60_000) {
      if (record.end.epochMs > current.endMs) {
        current.endMs = record.end.epochMs;
        current.endLocalMs = record.end.localMs;
        current.endMinute = minuteOfDay(record.end);
      }
      continue;
    }
    clusters.push({
      startMinute: minuteOfDay(record.start),
      endMinute: minuteOfDay(record.end),
      startMs: record.start.epochMs,
      endMs: record.end.epochMs,
      startLocalMs: record.start.localMs,
      endLocalMs: record.end.localMs,
      hours: new Set(),
    });
  }

  // 眠りが跨いだ時刻帯をローカル時刻で記録する（行動の推定はしない。睡眠時間帯の形だけを持つ）
  for (const cluster of clusters) {
    let cursor = cluster.startLocalMs;
    while (cursor < cluster.endLocalMs) {
      cluster.hours.add(hourOfLocalMs(cursor));
      cursor = Math.min((Math.floor(cursor / 3_600_000) + 1) * 3_600_000, cluster.endLocalMs);
    }
  }
  return clusters;
}

/**
 * ローカル時刻（分オフセットを足したミリ秒）から時を取り出す。
 * @param {number} localMs
 */
function hourOfLocalMs(localMs) {
  const date = new Date(localMs);
  return date.getUTCHours();
}

/**
 * @param {LocalSlot} slot
 */
function minuteOfDay(slot) {
  return slot.hour * 60 + slot.minute;
}

/**
 * @param {number} minute
 */
export function formatClock(minute) {
  const normalized = ((minute % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const rest = normalized % 60;
  return `${String(hour).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/**
 * 就寝・起床のように日付をまたぐ時刻の平均。円周上の平均を使う。
 * @param {number[]} minutes
 */
export function circularMeanClock(minutes) {
  if (minutes.length === 0) return 0;
  let x = 0;
  let y = 0;
  for (const minute of minutes) {
    const angle = (minute / 1440) * 2 * Math.PI;
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  let mean = Math.atan2(y / minutes.length, x / minutes.length);
  if (mean < 0) mean += 2 * Math.PI;
  const raw = (mean / (2 * Math.PI)) * 1440;
  return (Math.round(raw / CLOCK_ROUNDING) * CLOCK_ROUNDING) % 1440;
}

/**
 * 集計結果を公開用ファイルへ変換する。
 * @param {ReturnType<typeof createAccumulator>} accumulator
 * @param {Date} [now]
 * @returns {unknown}
 */
export function finalize(accumulator, now = new Date()) {
  const nights = clusterNights(accumulator).filter((night) => night.endMs - night.startMs >= MIN_NIGHT_MS);
  const observed = nights.length;

  const sleepStarts = nights.map((night) => night.startMinute);
  const sleepEnds = nights.map((night) => night.endMinute);

  const hourProfile = Array.from({ length: 24 }, (_, hour) => {
    const asleep = observed === 0 ? 0 : nights.filter((night) => night.hours.has(hour)).length / observed;
    return {
      hour,
      observed,
      asleep: Math.round(asleep * 100) / 100,
    };
  });

  const slotProfile = Array.from({ length: SLOT_COUNT }, (_, slot) => {
    const center = slot * SLOT_MINUTES + SLOT_MINUTES / 2;
    const asleep =
      observed === 0
        ? 0
        : nights.filter((night) => withinWindow(center, night.startMinute, night.endMinute)).length / observed;
    return {
      slot,
      observed,
      asleep: Math.round(asleep * 100) / 100,
    };
  });

  return {
    version: 3,
    provenance: "health-export",
    generated_at: now.toISOString(),
    coverage_days: observed,
    sleep_window: {
      start: formatClock(circularMeanClock(sleepStarts)),
      end: formatClock(circularMeanClock(sleepEnds)),
    },
    hour_profile: hourProfile,
    slot_profile: slotProfile,
    withheld: WITHHELD,
  };
}

export const WITHHELD = [
  "心拍・HRV・血中酸素などの生理指標",
  "歩数・移動距離・ワークアウトの記録",
  "日付ごとの就寝・起床時刻と睡眠時間",
  "外出・在宅・移動などの具体的な行動の推定",
  "位置情報・訪問履歴・端末識別子",
];

/**
 * サンプル（実データ未接続時）。UI の検証用で、実測ではないことが provenance に残る。
 * @param {Date} [now]
 * @returns {unknown}
 */
export function sampleFile(now = new Date()) {
  const BEDTIME = 1 * 60 + 10;
  const WAKE = 7 * 60 + 5;
  const hourProfile = Array.from({ length: 24 }, (_, hour) => {
    const minute = hour * 60;
    const inWindow = withinWindow(minute, BEDTIME, WAKE);
    const edge = withinWindow(minute, BEDTIME - 30, BEDTIME + 30) || withinWindow(minute, WAKE - 30, WAKE + 30);
    const asleep = inWindow ? (edge ? 0.72 : 0.94) : edge ? 0.18 : 0.02;
    return { hour, observed: 84, asleep };
  });
  const slotProfile = Array.from({ length: SLOT_COUNT }, (_, slot) => {
    const minute = slot * SLOT_MINUTES + SLOT_MINUTES / 2;
    const inWindow = withinWindow(minute, BEDTIME, WAKE);
    const edge = withinWindow(minute, BEDTIME - 30, BEDTIME + 30) || withinWindow(minute, WAKE - 30, WAKE + 30);
    const asleep = inWindow ? (edge ? 0.72 : 0.94) : edge ? 0.18 : 0.02;
    return { slot, observed: 84, asleep };
  });
  return {
    version: 3,
    provenance: "sample-schedule",
    generated_at: now.toISOString(),
    coverage_days: 84,
    sleep_window: { start: formatClock(BEDTIME), end: formatClock(WAKE) },
    hour_profile: hourProfile,
    slot_profile: slotProfile,
    withheld: WITHHELD,
  };
}

/**
 * @param {number} minute
 * @param {number} start
 * @param {number} end
 */
function withinWindow(minute, start, end) {
  const from = ((start % 1440) + 1440) % 1440;
  const to = ((end % 1440) + 1440) % 1440;
  const value = ((minute % 1440) + 1440) % 1440;
  return from <= to ? value >= from && value < to : value >= from || value < to;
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
  const sample = args.includes("--sample");
  const input = args.find((arg, index) => !arg.startsWith("--") && !(outIndex >= 0 && index === outIndex + 1));

  if (!sample && input === undefined) {
    console.error("usage: node scripts/aggregate-health.mjs <export.zip|export.xml> [--out data/human.json]");
    console.error("       node scripts/aggregate-health.mjs --sample");
    process.exitCode = 1;
    return;
  }

  let raw;
  if (input === undefined) {
    raw = sampleFile();
    console.log("sample schedule selected (provenance=sample-schedule)");
  } else {
    const accumulator = createAccumulator();
    const stream = await openExportXml(input);
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of lines) {
      const record = parseHealthLine(line);
      if (record !== null) addSleepRecord(accumulator, record);
    }
    raw = finalize(accumulator);
    const clusters = clusterNights(accumulator);
    const kept = clusters.filter((night) => night.endMs - night.startMs >= MIN_NIGHT_MS).length;
    console.log(`export parsed: ${accumulator.records} sleep records, ${kept} nights used (of ${clusters.length} sleep episodes)`);
  }

  // 契約検証（禁止キー混入・形式違反はここで停止する）
  const human = parseHumanFile(raw);
  await writeFile(out, `${JSON.stringify(human, null, 2)}\n`, "utf8");
  console.log(`wrote ${out} (sleep window ${human.sleep_window.start}–${human.sleep_window.end}, ${human.coverage_days} nights)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
