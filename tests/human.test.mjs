import assert from "node:assert/strict";
import test from "node:test";
import {
  estimateHuman,
  formatDuration,
  freshness,
  minutesOf,
  scheduleBand,
  windowMinutes,
} from "../src/lib/human.mjs";

/**
 * 睡眠時間帯 01:10–07:05 の平均スケジュール（サンプルと同じ形）。
 * @param {Partial<Record<number, number>>} [overrides] 時刻 → 睡眠確率
 */
function human(overrides = {}) {
  return {
    version: 3,
    provenance: "health-export",
    generated_at: "2026-12-01T00:00:00.000Z",
    coverage_days: 84,
    sleep_window: { start: "01:10", end: "07:05" },
    hour_profile: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      observed: 84,
      asleep: overrides[hour] ?? (hour >= 1 && hour <= 6 ? 0.94 : 0.02),
    })),
    slot_profile: Array.from({ length: 96 }, (_, slot) => ({
      slot,
      observed: 84,
      asleep: overrides[Math.floor(slot / 4)] ?? (slot >= 4 && slot < 28 ? 0.94 : 0.02),
    })),
    withheld: ["心拍"],
  };
}

test("reports sleep inside the average sleep window", () => {
  // 2026-12-03 03:30 JST
  const estimate = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.equal(estimate.hour, 3);
  assert.equal(estimate.state, "asleep");
  assert.equal(estimate.label, "普段のスケジュールでは睡眠中");
  assert.ok(estimate.confidence > 0.9);
});

test("reports an awake schedule outside the sleep window", () => {
  // 2026-12-03 14:00 JST
  const estimate = estimateHuman(human(), new Date("2026-12-03T05:00:00.000Z"));
  assert.equal(estimate.state, "awake");
  assert.equal(estimate.hourLabel, "14:00");
  assert.equal(estimate.label, "普段のスケジュールでは起床時間帯");
});

test("never claims a specific activity", () => {
  const estimate = estimateHuman(human(), new Date("2026-12-03T07:10:00.000Z"));
  const copy = JSON.stringify(estimate);
  assert.doesNotMatch(copy, /散歩|外出|在宅|移動|away|walking/i);
  assert.deepEqual(Object.keys(estimate).includes("profile"), false);
});

test("points at the schedule boundary for the next change", () => {
  const asleep = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.deepEqual(asleep.next, { clock: "07:05", state: "awake", stateLabel: "起床時間帯" });

  const awake = estimateHuman(human(), new Date("2026-12-03T05:00:00.000Z"));
  assert.deepEqual(awake.next, { clock: "01:10", state: "asleep", stateLabel: "睡眠時間帯" });
});

test("handles a window that crosses midnight", () => {
  const window = { start: "23:30", end: "06:30" };
  assert.equal(windowMinutes(window), 420);
  assert.equal(formatDuration(420), "7時間");
  assert.equal(formatDuration(85), "1時間25分");
  assert.equal(formatDuration(40), "40分");
  assert.equal(minutesOf("01:10"), 70);
});

test("builds a quarter-hour band from the average schedule", () => {
  const band = scheduleBand(human());
  assert.equal(band.length, 96);
  assert.equal(band[12].tone, "asleep");
  assert.equal(band[12].slotLabel, "03:00");
  assert.equal(band[56].tone, "awake");
  assert.equal(band[56].slotLabel, "14:00");
  assert.ok(band[56].confidence > 0.9);
});

test("returns unknown when the hour has no observations", () => {
  const estimate = estimateHuman(human({ 9: 0 }), new Date("2026-12-03T00:30:00.000Z"));
  const noData = { ...human(), hour_profile: human().hour_profile.map((point) => point.hour === 9 ? { ...point, observed: 0 } : point) };
  const unknown = estimateHuman(noData, new Date("2026-12-03T00:30:00.000Z"));
  assert.equal(unknown.state, "unknown");
  assert.equal(unknown.confidence, 0);
  assert.equal(unknown.next, null);
  assert.equal(estimate.state, "awake");
});

test("surfaces window and duration labels for the panel", () => {
  const estimate = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.equal(estimate.windowLabel, "01:10–07:05");
  assert.equal(estimate.durationLabel, "5時間55分");
  assert.equal(estimate.sleepProbability, 0.94);
});

test("flags stale aggregation and sample provenance", () => {
  const stale = freshness({ ...human(), provenance: "sample-schedule" }, new Date("2027-02-01T00:00:00.000Z"));
  assert.equal(stale.stale, true);
  assert.equal(stale.provenanceLabel, "サンプル・スケジュール（実データ未接続）");
  assert.equal(stale.coverageLabel, "84 泊分");

  const fresh = freshness(human(), new Date("2026-12-01T02:00:00.000Z"));
  assert.equal(fresh.stale, false);
  assert.equal(fresh.provenanceLabel, "Apple Watch の睡眠記録（ローカル処理）");
});
