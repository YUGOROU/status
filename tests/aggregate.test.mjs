import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  addRecord,
  classifyBucket,
  createAccumulator,
  finalize,
  localHourOf,
  parseHealthLine,
  sampleFile,
} from "../scripts/aggregate-health.mjs";
import { parseHumanFile } from "../src/lib/contract.mjs";

const run = promisify(execFile);

const sleepLine =
  '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" unit="" creationDate="2026-12-02 23:44:00 +0900" startDate="2026-12-02 23:30:00 +0900" endDate="2026-12-03 07:10:00 +0900" value="HKCategoryValueSleepAnalysisAsleepCore"/>';
const stepsLine =
  '<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Watch" unit="count" creationDate="2026-12-02 15:00:00 +0900" startDate="2026-12-02 15:10:00 +0900" endDate="2026-12-02 15:20:00 +0900" value="412"/>';
const heartLine =
  '<Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Watch" unit="count/min" creationDate="2026-12-02 15:00:00 +0900" startDate="2026-12-02 15:00:00 +0900" endDate="2026-12-02 15:00:00 +0900" value="63"/>';
const workoutLine =
  '<Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="32" durationUnit="min" startDate="2026-12-02 16:05:00 +0900" endDate="2026-12-02 16:37:00 +0900"/>';
const header = '<?xml version="1.0"?><HealthData locale="ja_JP">';

test("parses sleep, step and walking workout records", () => {
  assert.equal(parseHealthLine(sleepLine)?.kind, "sleep");
  assert.equal(parseHealthLine(stepsLine)?.kind, "steps");
  assert.equal(parseHealthLine(stepsLine)?.amount, 412);
  assert.equal(parseHealthLine(workoutLine)?.kind, "workout");
});

test("ignores heart rate and other records that must never be published", () => {
  assert.equal(parseHealthLine(heartLine), null);
  assert.equal(parseHealthLine("<Record type=\"HKQuantityTypeIdentifierBodyMass\"/>"), null);
  assert.equal(parseHealthLine("<ExportDate value=\"2026-12-03 08:00:00 +0900\"/>"), null);
});

test("reads the local hour from the export's own offset", () => {
  const slot = localHourOf("2026-12-02 23:30:00 +0900");
  assert.equal(slot?.hour, 23);
  assert.equal(slot?.day, "2026-12-02");
  assert.equal(localHourOf("not a date"), null);
});

test("splits an overnight sleep interval across hour buckets", () => {
  const accumulator = createAccumulator();
  addRecord(accumulator, { kind: "sleep", start: "2026-12-02 23:30:00 +0900", end: "2026-12-03 01:00:00 +0900", amount: 0 });
  const lateNight = accumulator.buckets.get("2026-12-02-23");
  const afterMidnight = accumulator.buckets.get("2026-12-03-00");
  assert.equal(lateNight?.sleepMs, 30 * 60_000);
  assert.equal(afterMidnight?.sleepMs, 60 * 60_000);
  assert.ok(accumulator.days.has("2026-12-03"));
});

test("classifies an hour from sleep and step evidence", () => {
  assert.equal(classifyBucket(undefined).state, "unknown");
  assert.equal(classifyBucket({ sleepMs: 40 * 60_000, steps: 0, walkMs: 0 }).state, "asleep");
  assert.equal(classifyBucket({ sleepMs: 0, steps: 420, walkMs: 0 }).state, "active");
  assert.equal(classifyBucket({ sleepMs: 0, steps: 0, walkMs: 12 * 60_000 }).state, "active");
  assert.equal(classifyBucket({ sleepMs: 0, steps: 60, walkMs: 0 }).state, "awake");
});

test("produces a publishable file with no raw measurements", () => {
  const accumulator = createAccumulator();
  addRecord(accumulator, { kind: "sleep", start: "2026-12-02 23:30:00 +0900", end: "2026-12-03 07:10:00 +0900", amount: 0 });
  addRecord(accumulator, { kind: "steps", start: "2026-12-02 15:10:00 +0900", end: "2026-12-02 15:20:00 +0900", amount: 412 });
  addRecord(accumulator, { kind: "workout", start: "2026-12-02 16:05:00 +0900", end: "2026-12-02 16:37:00 +0900", amount: 0 });

  const human = parseHumanFile(finalize(accumulator));
  assert.equal(human.provenance, "health-export");
  assert.equal(human.hour_profile.length, 24);
  assert.equal(human.recent_24h.length, 24);
  assert.equal(human.coverage.days, 2);
  assert.deepEqual(human.coverage.from, "2026-12-02");
  assert.deepEqual(human.coverage.to, "2026-12-03");

  const serialized = JSON.stringify(human);
  assert.doesNotMatch(serialized, /steps|sleepMs|heart|HKQuantity/);
  assert.equal(human.hour_profile[23].asleep, 1);
  assert.equal(human.hour_profile[16].active, 1);
});

test("the sample timetable is itself contract-valid and marked as sample", () => {
  const human = parseHumanFile(sampleFile());
  assert.equal(human.provenance, "sample-timetable");
  assert.equal(human.hour_profile[3].asleep, 0.9);
});

test("the CLI reads an export.xml and writes only the aggregate", async () => {
  const dir = await mkdtemp(join(tmpdir(), "status-health-"));
  const xmlPath = join(dir, "export.xml");
  const outPath = join(dir, "human.json");
  await writeFile(
    xmlPath,
    [header, sleepLine, stepsLine, heartLine, workoutLine, "</HealthData>"].join("\n"),
    "utf8",
  );

  await run(process.execPath, ["scripts/aggregate-health.mjs", xmlPath, "--out", outPath], {
    cwd: new URL("..", import.meta.url).pathname,
  });

  const written = await readFile(outPath, "utf8");
  const human = parseHumanFile(JSON.parse(written));
  assert.equal(human.provenance, "health-export");
  assert.equal(human.coverage.days, 2);
  assert.doesNotMatch(written, /63|412/);
});

test("the committed human.json satisfies the published contract", async () => {
  const raw = JSON.parse(await readFile(new URL("../data/human.json", import.meta.url), "utf8"));
  const human = parseHumanFile(raw);
  assert.equal(human.hour_profile.length, 24);
  assert.ok(human.withheld.length > 0);
});
