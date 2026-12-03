import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  addSleepRecord,
  circularMeanClock,
  clusterNights,
  createAccumulator,
  finalize,
  formatClock,
  localSlotOf,
  parseHealthLine,
  sampleFile,
} from "../scripts/aggregate-health.mjs";
import { parseHumanFile } from "../src/lib/contract.mjs";

const run = promisify(execFile);
const NOW = new Date("2026-12-03T05:00:00.000Z");

const sleepRecord = (start, end) =>
  `<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="${start}" endDate="${end}" value="HKCategoryValueSleepAnalysisAsleepCore"/>`;
const bedtime = "2026-12-02 23:40:00 +0900";
const wakeTime = "2026-12-03 06:50:00 +0900";
const header = '<?xml version="1.0"?><HealthData locale="ja_JP">';

test("reads sleep records and ignores every other record type", () => {
  assert.deepEqual(parseHealthLine(sleepRecord(bedtime, wakeTime)), { start: bedtime, end: wakeTime });
  // 歩数・心拍・ワークアウトは読まない（行動を推定しないため）
  assert.equal(
    parseHealthLine('<Record type="HKQuantityTypeIdentifierStepCount" startDate="2026-12-02 15:10:00 +0900" endDate="2026-12-02 15:20:00 +0900" value="412"/>'),
    null,
  );
  assert.equal(
    parseHealthLine('<Record type="HKQuantityTypeIdentifierHeartRate" startDate="2026-12-02 15:00:00 +0900" endDate="2026-12-02 15:00:00 +0900" value="63"/>'),
    null,
  );
  assert.equal(
    parseHealthLine('<Workout workoutActivityType="HKWorkoutActivityTypeWalking" startDate="2026-12-02 16:05:00 +0900" endDate="2026-12-02 16:37:00 +0900"/>'),
    null,
  );
  // 在床のみ・覚醒は睡眠ではない
  assert.equal(
    parseHealthLine('<Record type="HKCategoryTypeIdentifierSleepAnalysis" startDate="2026-12-02 22:00:00 +0900" endDate="2026-12-02 23:00:00 +0900" value="HKCategoryValueSleepAnalysisInBed"/>'),
    null,
  );
});

test("parses the export's own local offset", () => {
  const slot = localSlotOf(bedtime);
  assert.equal(slot?.hour, 23);
  assert.equal(slot?.minute, 40);
  assert.equal(slot?.day, "2026-12-02");
  assert.equal(localSlotOf("nope"), null);
});

test("groups a night across midnight and records its hours", () => {
  const accumulator = createAccumulator();
  addSleepRecord(accumulator, { start: bedtime, end: wakeTime });
  const nights = clusterNights(accumulator);
  assert.equal(nights.length, 1, "one night, not two");
  const night = nights[0];
  assert.equal(night.startMinute, 23 * 60 + 40);
  assert.equal(night.endMinute, 6 * 60 + 50);
  assert.deepEqual([...night.hours].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 23]);
});

test("merges staged sleep records of the same night", () => {
  const accumulator = createAccumulator();
  addSleepRecord(accumulator, { start: bedtime, end: "2026-12-03 02:00:00 +0900" });
  addSleepRecord(accumulator, { start: "2026-12-03 02:30:00 +0900", end: wakeTime });
  const nights = clusterNights(accumulator);
  assert.equal(nights.length, 1);
  const night = nights[0];
  assert.equal(night.startMinute, 23 * 60 + 40);
  assert.equal(night.endMinute, 6 * 60 + 50);
});

test("averages clock times on a circle", () => {
  assert.equal(circularMeanClock([23 * 60 + 50, 10]), 0);
  assert.equal(formatClock(circularMeanClock([70, 70])), "01:10");
  assert.equal(formatClock(0), "00:00");
  assert.equal(formatClock(1440 + 70), "01:10");
});

test("publishes only the average sleep window and per-hour probability", () => {
  const accumulator = createAccumulator();
  addSleepRecord(accumulator, { start: bedtime, end: wakeTime });
  addSleepRecord(accumulator, { start: "2026-12-01 00:10:00 +0900", end: "2026-12-01 06:40:00 +0900" });

  const human = parseHumanFile(finalize(accumulator, NOW));
  assert.equal(human.version, 3);
  assert.equal(human.provenance, "health-export");
  assert.equal(human.coverage_days, 2);
  assert.deepEqual(human.sleep_window, { start: "23:55", end: "06:45" });
  assert.equal(human.hour_profile[3].asleep, 1);
  assert.equal(human.hour_profile[15].asleep, 0);
  assert.equal(human.slot_profile.length, 96);
  assert.equal(human.slot_profile[12].asleep, 1, "03:00 is inside both nights");
  assert.equal(human.slot_profile[60].asleep, 0, "15:00 is awake in both nights");
  assert.equal(human.slot_profile[0].asleep, 0.5, "00:00 catches only the 23:55 night");

  const serialized = JSON.stringify(human);
  assert.doesNotMatch(serialized, /steps|heart|active|recent|workout|duration/i);
});

test("keeps an afternoon nap out of the night average", () => {
  const accumulator = createAccumulator();
  addSleepRecord(accumulator, { start: bedtime, end: wakeTime });
  addSleepRecord(accumulator, { start: "2026-12-02 14:00:00 +0900", end: "2026-12-02 14:40:00 +0900" });
  assert.equal(clusterNights(accumulator).length, 2, "a long gap is a separate sleep episode");

  const human = parseHumanFile(finalize(accumulator, NOW));
  assert.equal(human.coverage_days, 1);
  assert.equal(human.hour_profile[14].asleep, 0);
});

test("the sample schedule is contract-valid and marked as sample", () => {
  const human = parseHumanFile(sampleFile(NOW));
  assert.equal(human.provenance, "sample-schedule");
  assert.deepEqual(human.sleep_window, { start: "01:10", end: "07:05" });
  assert.ok(human.hour_profile[3].asleep > 0.9);
  assert.ok(human.hour_profile[15].asleep < 0.1);
  assert.equal(human.slot_profile.length, 96);
  assert.ok(human.slot_profile[12].asleep > 0.9);
});

test("the CLI reads an export.xml and writes only the aggregate", async () => {
  const dir = await mkdtemp(join(tmpdir(), "status-health-"));
  const xmlPath = join(dir, "export.xml");
  const outPath = join(dir, "human.json");
  await writeFile(
    xmlPath,
    [
      header,
      sleepRecord(bedtime, "2026-12-03 02:00:00 +0900"),
      '<Record type="HKQuantityTypeIdentifierStepCount" startDate="2026-12-02 15:10:00 +0900" endDate="2026-12-02 15:20:00 +0900" value="412"/>',
      '<Record type="HKQuantityTypeIdentifierHeartRate" startDate="2026-12-02 15:00:00 +0900" endDate="2026-12-02 15:00:00 +0900" value="63"/>',
      sleepRecord("2026-12-03 02:20:00 +0900", wakeTime),
      "</HealthData>",
    ].join("\n"),
    "utf8",
  );

  await run(process.execPath, ["scripts/aggregate-health.mjs", xmlPath, "--out", outPath], {
    cwd: new URL("..", import.meta.url).pathname,
  });

  const written = await readFile(outPath, "utf8");
  const human = parseHumanFile(JSON.parse(written));
  assert.equal(human.provenance, "health-export");
  assert.equal(human.coverage_days, 1);
  assert.doesNotMatch(written, /HKQuantity|StepCount|HeartRate|"value"/i);
});

test("the CLI refuses to run without an export path or --sample", async () => {
  await assert.rejects(
    run(process.execPath, ["scripts/aggregate-health.mjs"], { cwd: new URL("..", import.meta.url).pathname }),
    (error) => error.code === 1 && /usage:/.test(error.stderr),
  );
});

test("the committed human.json satisfies the published contract", async () => {
  const raw = JSON.parse(await readFile(new URL("../data/human.json", import.meta.url), "utf8"));
  const human = parseHumanFile(raw);
  assert.equal(human.hour_profile.length, 24);
  assert.equal(human.slot_profile.length, 96);
  assert.ok(human.withheld.some((item) => item.includes("行動")));
});
