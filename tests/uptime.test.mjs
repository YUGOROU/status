import assert from "node:assert/strict";
import test from "node:test";
import {
  MONITOR,
  buildIncidents,
  compactChecks,
  dayWindows,
  latencySeries,
  levelFromUptime,
  overallLevel,
  percentile,
  summarizeTarget,
} from "../src/lib/uptime.mjs";

/** 2026-12-03 14:32 JST */
const NOW = new Date("2026-12-03T05:32:00.000Z");

/**
 * @param {string} at
 * @param {boolean} ok
 * @param {number | null} ms
 * @param {string} target
 */
const check = (at, ok, ms, target = "research-agent") => ({ target, at, ok, status: ok ? 200 : 503, ms });

test("formats 90 day windows oldest first in JST", () => {
  const windows = dayWindows(NOW, 90);
  assert.equal(windows.length, 90);
  assert.equal(windows.at(-1).key, "2026-12-03");
  assert.equal(windows[0].key, "2026-09-05");
  assert.equal(windows.at(-1).label, "12/3");
});

test("computes uptime windows and separates slow-but-healthy responses", () => {
  const checks = [
    check("2026-12-03T05:00:00.000Z", true, 1200),
    check("2026-12-03T05:10:00.000Z", true, 6400),
    check("2026-12-03T05:20:00.000Z", false, 250),
    check("2026-11-25T05:00:00.000Z", true, 900),
    check("2026-08-01T05:00:00.000Z", true, 900),
  ];
  const summary = summarizeTarget(checks, "research-agent", { now: NOW });
  assert.equal(summary.total, 4, "checks older than the retention window are ignored");
  assert.equal(summary.slow, 1);
  assert.equal(summary.uptime.d1, (2 / 3) * 100);
  assert.equal(summary.uptime.d90, 75);
  assert.equal(summary.p95, 6400);
  assert.equal(summary.level, "outage", "the most recent check failed");
  const today = summary.days.at(-1);
  assert.equal(today.total, 3);
  assert.equal(today.slow, 1);
  assert.equal(summary.days[0].level, "nodata");
});

test("keeps a window without observations as no-data instead of zero", () => {
  const summary = summarizeTarget([], "site", { now: NOW });
  assert.equal(summary.uptime.d1, null);
  assert.equal(summary.level, "nodata");
  assert.equal(summary.last, null);
  assert.ok(summary.days.every((day) => day.level === "nodata"));
});

test("groups consecutive failures into one incident", () => {
  const checks = [
    check("2026-12-03T01:00:00.000Z", true, 800),
    check("2026-12-03T01:10:00.000Z", false, 500),
    check("2026-12-03T01:20:00.000Z", false, 400),
    check("2026-12-03T01:30:00.000Z", true, 900),
  ];
  const incidents = buildIncidents(checks, { intervalMinutes: 10 });
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].checks, 2);
  assert.equal(incidents[0].startedAt, "2026-12-03T01:10:00.000Z");
  assert.equal(incidents[0].endedAt, "2026-12-03T01:20:00.000Z");
  assert.equal(incidents[0].durationMs, 10 * 60_000);
});

test("splits failures that are separated by more than three intervals", () => {
  const checks = [
    check("2026-12-03T01:10:00.000Z", false, 500),
    check("2026-12-03T02:30:00.000Z", false, 500),
  ];
  const incidents = buildIncidents(checks, { intervalMinutes: 10 });
  assert.equal(incidents.length, 2);
});

test("keeps an ongoing failure open with a null end", () => {
  const incidents = buildIncidents([check("2026-12-03T01:10:00.000Z", false, 500)], { intervalMinutes: 10 });
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].endedAt, null);
});

test("tracks incidents per target independently", () => {
  const checks = [
    check("2026-12-03T01:10:00.000Z", false, 500, "site"),
    check("2026-12-03T01:20:00.000Z", false, 500, "research-agent"),
  ];
  const incidents = buildIncidents(checks, { intervalMinutes: 10 });
  assert.deepEqual(incidents.map((incident) => incident.target).sort(), ["research-agent", "site"]);
});

test("derives severity from uptime thresholds", () => {
  assert.equal(levelFromUptime(null), "nodata");
  assert.equal(levelFromUptime(100), "operational");
  assert.equal(levelFromUptime(99.5), "degraded");
  assert.equal(levelFromUptime(97), "partial");
  assert.equal(levelFromUptime(80), "outage");
});

test("worst component decides the overall status", () => {
  const ok = summarizeTarget([check("2026-12-03T05:00:00.000Z", true, 900)], "research-agent", { now: NOW });
  const down = summarizeTarget([check("2026-12-03T05:00:00.000Z", false, 900, "site")], "site", { now: NOW });
  assert.equal(overallLevel([ok]), "operational");
  assert.equal(overallLevel([ok, down]), "outage");
});

test("builds a daily latency series with gaps", () => {
  const checks = [
    check("2026-12-01T05:00:00.000Z", true, 1000),
    check("2026-12-01T05:10:00.000Z", true, 3000),
    check("2026-12-03T05:00:00.000Z", true, 5000, "site"),
  ];
  const series = latencySeries(checks, "research-agent", { now: NOW, days: 3 });
  assert.equal(series.length, 3);
  assert.equal(series[0].key, "2026-12-01");
  assert.equal(series[0].p50, 1000);
  assert.equal(series[0].p95, 3000);
  assert.equal(series[1].p95, null, "a day without observations stays empty");
});

test("computes nearest-rank percentiles and null for empty input", () => {
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([10], 0.95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assert.equal(MONITOR.slowMs, 5000);
});

test("keeps recent checks at probe resolution", () => {
  const checks = [
    check("2026-12-03T05:00:00.000Z", true, 900),
    check("2026-12-03T05:15:00.000Z", true, 950),
    check("2026-12-03T05:30:00.000Z", true, 1000),
  ];
  assert.equal(compactChecks(checks, { now: NOW, rawDays: 14 }).length, 3);
});

test("compresses checks older than rawDays to one per hour per target", () => {
  const checks = [
    check("2026-11-01T05:00:00.000Z", true, 900),
    check("2026-11-01T05:05:00.000Z", true, 950),
    check("2026-11-01T05:10:00.000Z", true, 1000),
    check("2026-11-01T06:00:00.000Z", true, 800),
    check("2026-11-01T05:05:00.000Z", true, 700, "site"),
  ];
  const compacted = compactChecks(checks, { now: NOW, rawDays: 14 });
  assert.equal(compacted.length, 3, "two hours for one target, one for the other");
  assert.equal(compacted.at(-1).ms, 800, "the newest healthy sample in the hour wins");
  assert.deepEqual([...new Set(compacted.map((entry) => entry.target))].sort(), ["research-agent", "site"]);
});

test("compaction keeps a failure instead of the healthy neighbours", () => {
  const checks = [
    check("2026-11-01T05:00:00.000Z", true, 900),
    check("2026-11-01T05:10:00.000Z", false, 500),
    check("2026-11-01T05:20:00.000Z", true, 800),
  ];
  const compacted = compactChecks(checks, { now: NOW, rawDays: 14 });
  assert.equal(compacted.length, 1);
  assert.equal(compacted[0].ok, false);
  assert.equal(compacted[0].at, "2026-11-01T05:10:00.000Z");
});

test("drops duplicate probe records from the same bucket", () => {
  const checks = [
    check("2026-12-03T05:31:55.203Z", true, 1152),
    check("2026-12-03T05:31:55.222Z", true, 1153),
  ];
  const compacted = compactChecks(checks, { now: NOW, rawDays: 14, rawMinutes: 5 });
  assert.equal(compacted.length, 1);
  assert.equal(compacted[0].at, "2026-12-03T05:31:55.222Z", "the later duplicate wins");
});
