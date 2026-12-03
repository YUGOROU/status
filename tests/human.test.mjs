import assert from "node:assert/strict";
import test from "node:test";
import { estimateHuman, freshness, recentBand } from "../src/lib/human.mjs";

/** @param {Partial<Record<number, { asleep?: number, active?: number, observed?: number }>>} overrides */
function profile(overrides) {
  return Array.from({ length: 24 }, (_, hour) => {
    const override = overrides[hour];
    const asleep = override?.asleep ?? 0.02;
    const active = override?.active ?? 0.1;
    return { hour, observed: override?.observed ?? 80, asleep, active };
  });
}

const sleepAtNight = {
  0: { asleep: 0.92 },
  1: { asleep: 0.96 },
  2: { asleep: 0.97 },
  3: { asleep: 0.98 },
  4: { asleep: 0.97 },
  5: { asleep: 0.95 },
  6: { asleep: 0.8 },
  7: { asleep: 0.3, active: 0.45 },
  16: { asleep: 0.05, active: 0.6 },
};

/** @param {Partial<Record<number, { asleep?: number, active?: number, observed?: number }>>} overrides */
function human(overrides = sleepAtNight) {
  return {
    version: 1,
    provenance: "health-export",
    generated_at: "2026-12-01T00:00:00.000Z",
    coverage: { days: 84, from: "2026-09-01", to: "2026-11-30" },
    hour_profile: profile(overrides),
    recent_24h: Array.from({ length: 24 }, (_, index) => ({
      local_hour: index,
      state: overrides[index]?.asleep && overrides[index].asleep > 0.6 ? "asleep" : "awake",
      confidence: 0.8,
    })),
    withheld: ["心拍"],
  };
}

test("estimates sleep during the habitual sleep window in JST", () => {
  // 2026-12-03 03:30 JST
  const estimate = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.equal(estimate.hour, 3);
  assert.equal(estimate.state, "asleep");
  assert.equal(estimate.label, "推定: 睡眠中");
  assert.ok(estimate.confidence > 0.9);
});

test("estimates an awake state outside the sleep window", () => {
  // 2026-12-03 14:00 JST
  const estimate = estimateHuman(human(), new Date("2026-12-03T05:00:00.000Z"));
  assert.equal(estimate.state, "awake");
  assert.equal(estimate.hourLabel, "14:00");
});

test("estimates walking when activity dominates", () => {
  const estimate = estimateHuman(human({ 16: { asleep: 0.05, active: 0.62 } }), new Date("2026-12-03T07:10:00.000Z"));
  assert.equal(estimate.hour, 16);
  assert.equal(estimate.state, "active");
  assert.equal(estimate.label, "推定: 散歩中");
});

test("reports the next state change and how far away it is", () => {
  const estimate = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.equal(estimate.next?.hour, 7);
  assert.equal(estimate.next?.state, "active");
  assert.equal(estimate.next?.inHours, 4);
});

test("derives a nightly maintenance window from the profile", () => {
  const estimate = estimateHuman(human(), new Date("2026-12-02T18:30:00.000Z"));
  assert.equal(estimate.maintenance?.label, "00:00–07:00");
  assert.equal(estimate.maintenance?.hours, 7);
});

test("returns unknown for hours without observations", () => {
  const estimate = estimateHuman(human({ 9: { observed: 0, asleep: 0, active: 0 } }), new Date("2026-12-03T00:30:00.000Z"));
  assert.equal(estimate.state, "unknown");
  assert.equal(estimate.confidence, 0);
});

test("exposes the last 24 hours as a band with tones", () => {
  const band = recentBand(human());
  assert.equal(band.length, 24);
  assert.equal(band[3].tone, "asleep");
  assert.equal(band[3].hourLabel, "03:00");
  assert.equal(band[9].tone, "awake");
});

test("flags stale aggregation and sample provenance", () => {
  const stale = freshness({ ...human(), provenance: "sample-timetable" }, new Date("2027-02-01T00:00:00.000Z"));
  assert.equal(stale.stale, true);
  assert.equal(stale.provenanceLabel, "サンプル・スケジュール（実データ未接続）");
  assert.match(stale.generatedLabel, /JST$/);

  const fresh = freshness(human(), new Date("2026-12-01T02:00:00.000Z"));
  assert.equal(fresh.stale, false);
  assert.equal(fresh.provenanceLabel, "Apple Watch 集計（ローカル処理）");
});
