import assert from "node:assert/strict";
import test from "node:test";
import { ContractError, parseHumanFile, parseProbeFile } from "../src/lib/contract.mjs";

const validCheck = {
  target: "research-agent",
  at: "2026-12-03T05:31:55.203Z",
  ok: true,
  status: 200,
  ms: 1152,
  detail: "ok=true documents=14",
};

const validHuman = {
  version: 3,
  provenance: "health-export",
  generated_at: "2026-12-03T05:00:00.000Z",
  coverage_days: 84,
  sleep_window: { start: "01:10", end: "07:05" },
  hour_profile: Array.from({ length: 24 }, (_, hour) => ({ hour, observed: 84, asleep: 0.1 })),
  slot_profile: Array.from({ length: 96 }, (_, slot) => ({ slot, observed: 84, asleep: 0.1 })),
  withheld: ["心拍"],
};

test("accepts a well-formed probe file", () => {
  const file = parseProbeFile({ version: 1, interval_minutes: 10, checks: [validCheck] });
  assert.equal(file.checks.length, 1);
  assert.equal(file.checks[0].ms, 1152);
});

test("rejects probe checks with a non-ISO timestamp", () => {
  assert.throws(
    () => parseProbeFile({ version: 1, interval_minutes: 10, checks: [{ ...validCheck, at: "yesterday" }] }),
    ContractError,
  );
});

test("rejects negative probe latency", () => {
  assert.throws(
    () => parseProbeFile({ version: 1, interval_minutes: 10, checks: [{ ...validCheck, ms: -1 }] }),
    ContractError,
  );
});

test("accepts the published human contract", () => {
  const human = parseHumanFile(validHuman);
  assert.equal(human.hour_profile.length, 24);
  assert.equal(human.slot_profile.length, 96);
  assert.equal(human.sleep_window.start, "01:10");
  assert.equal(human.coverage_days, 84);
});

test("rejects unknown top-level keys such as a per-hour observed band", () => {
  assert.throws(() => parseHumanFile({ ...validHuman, recent_24h: [] }), ContractError);
});

test("rejects behavior fields that would describe what he is doing", () => {
  const hourProfile = validHuman.hour_profile.map((point, index) =>
    index === 3 ? { ...point, active: 0.6 } : point,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, hour_profile: hourProfile }), /not allowed/);
});

test("rejects raw health values hiding inside the profile", () => {
  const hourProfile = validHuman.hour_profile.map((point, index) =>
    index === 3 ? { ...point, heart_rate: 52 } : point,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, hour_profile: hourProfile }), /not allowed/);
});

test("rejects a profile that is not exactly 24 hours", () => {
  assert.throws(
    () => parseHumanFile({ ...validHuman, hour_profile: validHuman.hour_profile.slice(0, 23) }),
    ContractError,
  );
});

test("rejects a schedule band that is not exactly 96 quarter hours", () => {
  assert.throws(
    () => parseHumanFile({ ...validHuman, slot_profile: validHuman.slot_profile.slice(0, 24) }),
    ContractError,
  );
});

test("rejects malformed clock times and empty windows", () => {
  assert.throws(() => parseHumanFile({ ...validHuman, sleep_window: { start: "25:00", end: "07:05" } }), ContractError);
  assert.throws(() => parseHumanFile({ ...validHuman, sleep_window: { start: "7:05", end: "07:05" } }), ContractError);
  assert.throws(() => parseHumanFile({ ...validHuman, sleep_window: { start: "07:05", end: "07:05" } }), ContractError);
});

test("rejects an unknown provenance and the old version", () => {
  assert.throws(() => parseHumanFile({ ...validHuman, provenance: "vibes" }), ContractError);
  assert.throws(() => parseHumanFile({ ...validHuman, version: 1 }), ContractError);
});

test("rejects out-of-range probabilities", () => {
  const hourProfile = validHuman.hour_profile.map((point, index) =>
    index === 2 ? { ...point, asleep: 1.4 } : point,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, hour_profile: hourProfile }), ContractError);
});
