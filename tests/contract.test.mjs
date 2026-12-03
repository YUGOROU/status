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
  version: 1,
  provenance: "health-export",
  generated_at: "2026-12-03T05:00:00.000Z",
  coverage: { days: 84, from: "2026-09-11", to: "2026-12-03" },
  hour_profile: Array.from({ length: 24 }, (_, hour) => ({ hour, observed: 80, asleep: 0.1, active: 0.2 })),
  recent_24h: Array.from({ length: 24 }, (_, index) => ({ local_hour: index, state: "awake", confidence: 0.7 })),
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
  assert.equal(human.recent_24h.length, 24);
});

test("rejects unknown top-level keys", () => {
  assert.throws(() => parseHumanFile({ ...validHuman, sleep_records: [] }), ContractError);
});

test("rejects raw health values hiding inside the profile", () => {
  const hourProfile = validHuman.hour_profile.map((point, index) =>
    index === 3 ? { ...point, heart_rate: 52 } : point,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, hour_profile: hourProfile }), /raw health data/);
});

test("rejects per-hour timestamps in the recent band", () => {
  const recent = validHuman.recent_24h.map((entry, index) =>
    index === 0 ? { ...entry, observed_at: "2026-12-03T05:00:00+09:00" } : entry,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, recent_24h: recent }), ContractError);
});

test("rejects a profile that is not exactly 24 hours", () => {
  assert.throws(
    () => parseHumanFile({ ...validHuman, hour_profile: validHuman.hour_profile.slice(0, 23) }),
    ContractError,
  );
});

test("rejects sleep and activity rates that sum above one", () => {
  const hourProfile = validHuman.hour_profile.map((point, index) =>
    index === 2 ? { ...point, asleep: 0.8, active: 0.5 } : point,
  );
  assert.throws(() => parseHumanFile({ ...validHuman, hour_profile: hourProfile }), ContractError);
});

test("rejects an unknown provenance", () => {
  assert.throws(() => parseHumanFile({ ...validHuman, provenance: "vibes" }), ContractError);
});
