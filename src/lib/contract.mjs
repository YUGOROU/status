/**
 * 公開データの契約。ビルド時に検証し、契約違反はビルド失敗にする。
 *
 * probes.json : 監視スクリプト（GitHub Actions cron）が追記する実測値。
 * human.json  : Mac 上で Apple Watch の書き出しを集計した「平均的な睡眠スケジュール」。
 *
 * human.json の公開範囲は意図的に狭い。睡眠時間帯の平均と、時間帯ごとの睡眠確率だけを持つ。
 * 日付別の記録・心拍・歩数・睡眠時間の生値・座標・端末情報は持たない。
 * 「今なにをしているか」も持たない（ビルド時刻と睡眠スケジュールから推定するだけ）。
 */

/** @typedef {{ target: string, at: string, ok: boolean, status: number | null, ms: number | null, detail?: string }} ProbeCheck */
/** @typedef {{ version: number, interval_minutes: number, checks: ProbeCheck[] }} ProbeFile */
/** @typedef {{ hour: number, observed: number, asleep: number }} HourSleepPoint */
/** @typedef {{ slot: number, observed: number, asleep: number }} SlotSleepPoint */
/** @typedef {{ start: string, end: string }} SleepWindow */
/** @typedef {{ version: number, provenance: HumanProvenance, generated_at: string, coverage_days: number, sleep_window: SleepWindow, hour_profile: HourSleepPoint[], slot_profile: SlotSleepPoint[], withheld: string[] }} HumanFile */
/** @typedef {"health-export" | "sample-schedule"} HumanProvenance */

export class ContractError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "ContractError";
  }
}

const PROVENANCES = /** @type {const} */ (["health-export", "sample-schedule"]);
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const HUMAN_TOP_LEVEL = new Set([
  "version",
  "provenance",
  "generated_at",
  "coverage_days",
  "sleep_window",
  "hour_profile",
  "slot_profile",
  "withheld",
]);

/** 心拍・歩数・座標など、公開しない値を示す名前。集計 JSON に現れたら失敗させる。 */
const FORBIDDEN_KEY = /(heart|hrv|steps?|cadence|distance|latitude|longitude|coordinate|altitude|weight|body|device|serial|uuid|sleep_seconds|duration|calorie|temperature|spo2|oxygen|blood|workout|active|recent)/i;

/**
 * Apple ヘルスケアの書き出し形式 "2026-12-02 23:45:00 +0900" を分解する。
 * 端末のローカル時刻とオフセットがそのまま入っているので、変換せずに読む。
 * @param {string} value
 * @returns {{ date: string, time: string, offsetMinutes: number } | null}
 */
export function parseHealthDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
  if (!match) return null;
  const sign = match[3] === "-" ? -1 : 1;
  return {
    date: match[1],
    time: match[2],
    offsetMinutes: sign * (Number(match[4]) * 60 + Number(match[5])),
  };
}

/**
 * @param {unknown} value
 * @returns {asserts value is Record<string, unknown>}
 */
function assertObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContractError("expected a JSON object");
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 */
function assertIsoDate(value, label) {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new ContractError(`${label} must be an ISO 8601 timestamp`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 */
function assertClock(value, label) {
  if (typeof value !== "string" || !CLOCK.test(value)) {
    throw new ContractError(`${label} must be a HH:MM clock time`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 */
function assertProbability(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ContractError(`${label} must be a number between 0 and 1`);
  }
}

/**
 * 再帰的に禁止キーを探す。行動や生の測定値が紛れ込むのを防ぐ最後の砦。
 * @param {unknown} value
 * @param {string} path
 */
function assertNoRawHealthData(value, path = "$") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoRawHealthData(item, `${path}[${index}]`));
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) {
      throw new ContractError(`${path}.${key} is not allowed: the status page publishes only the average sleep schedule`);
    }
    assertNoRawHealthData(nested, `${path}.${key}`);
  }
}

/**
 * @param {unknown} raw
 * @returns {ProbeFile}
 */
export function parseProbeFile(raw) {
  assertObject(raw);
  if (raw.version !== 1) throw new ContractError("probes.version must be 1");
  if (typeof raw.interval_minutes !== "number" || raw.interval_minutes <= 0) {
    throw new ContractError("probes.interval_minutes must be a positive number");
  }
  if (!Array.isArray(raw.checks)) throw new ContractError("probes.checks must be an array");
  const checks = raw.checks.map((check, index) => {
    assertObject(check);
    const where = `probes.checks[${index}]`;
    if (typeof check.target !== "string" || check.target.length === 0) {
      throw new ContractError(`${where}.target must be a non-empty string`);
    }
    assertIsoDate(check.at, `${where}.at`);
    if (typeof check.ok !== "boolean") throw new ContractError(`${where}.ok must be a boolean`);
    if (check.status !== null && typeof check.status !== "number") {
      throw new ContractError(`${where}.status must be a number or null`);
    }
    if (check.ms !== null && (typeof check.ms !== "number" || !Number.isFinite(check.ms) || check.ms < 0)) {
      throw new ContractError(`${where}.ms must be a non-negative number or null`);
    }
    if (check.detail !== undefined && typeof check.detail !== "string") {
      throw new ContractError(`${where}.detail must be a string`);
    }
    return /** @type {ProbeCheck} */ ({
      target: check.target,
      at: check.at,
      ok: check.ok,
      status: /** @type {number | null} */ (check.status),
      ms: /** @type {number | null} */ (check.ms),
      ...(check.detail === undefined ? {} : { detail: check.detail }),
    });
  });
  return { version: 1, interval_minutes: raw.interval_minutes, checks };
}

/**
 * @param {unknown} raw
 * @returns {HumanFile}
 */
export function parseHumanFile(raw) {
  assertObject(raw);
  for (const key of Object.keys(raw)) {
    if (!HUMAN_TOP_LEVEL.has(key)) {
      throw new ContractError(`human.${key} is not part of the published contract`);
    }
  }
  assertNoRawHealthData(raw);
  if (raw.version !== 3) throw new ContractError("human.version must be 3");
  if (!PROVENANCES.includes(/** @type {any} */ (raw.provenance))) {
    throw new ContractError(`human.provenance must be one of ${PROVENANCES.join(", ")}`);
  }
  assertIsoDate(raw.generated_at, "human.generated_at");
  if (typeof raw.coverage_days !== "number" || !Number.isInteger(raw.coverage_days) || raw.coverage_days < 0) {
    throw new ContractError("human.coverage_days must be a non-negative integer");
  }

  assertObject(raw.sleep_window);
  assertClock(raw.sleep_window.start, "human.sleep_window.start");
  assertClock(raw.sleep_window.end, "human.sleep_window.end");
  if (raw.sleep_window.start === raw.sleep_window.end) {
    throw new ContractError("human.sleep_window must span a non-zero interval");
  }

  if (!Array.isArray(raw.hour_profile) || raw.hour_profile.length !== 24) {
    throw new ContractError("human.hour_profile must have exactly 24 entries");
  }
  const hourProfile = raw.hour_profile.map((point, index) => {
    assertObject(point);
    const where = `human.hour_profile[${index}]`;
    for (const key of Object.keys(point)) {
      if (!["hour", "observed", "asleep"].includes(key)) {
        throw new ContractError(`${where}.${key} is not part of the published contract`);
      }
    }
    if (point.hour !== index) throw new ContractError(`${where}.hour must be ${index}`);
    if (typeof point.observed !== "number" || !Number.isInteger(point.observed) || point.observed < 0) {
      throw new ContractError(`${where}.observed must be a non-negative integer`);
    }
    assertProbability(point.asleep, `${where}.asleep`);
    return /** @type {HourSleepPoint} */ ({
      hour: index,
      observed: /** @type {number} */ (point.observed),
      asleep: /** @type {number} */ (point.asleep),
    });
  });

  if (!Array.isArray(raw.slot_profile) || raw.slot_profile.length !== 96) {
    throw new ContractError("human.slot_profile must have exactly 96 entries");
  }
  const slotProfile = raw.slot_profile.map((point, index) => {
    assertObject(point);
    const where = `human.slot_profile[${index}]`;
    for (const key of Object.keys(point)) {
      if (!["slot", "observed", "asleep"].includes(key)) {
        throw new ContractError(`${where}.${key} is not part of the published contract`);
      }
    }
    if (point.slot !== index) throw new ContractError(`${where}.slot must be ${index}`);
    if (typeof point.observed !== "number" || !Number.isInteger(point.observed) || point.observed < 0) {
      throw new ContractError(`${where}.observed must be a non-negative integer`);
    }
    assertProbability(point.asleep, `${where}.asleep`);
    return /** @type {SlotSleepPoint} */ ({
      slot: index,
      observed: /** @type {number} */ (point.observed),
      asleep: /** @type {number} */ (point.asleep),
    });
  });

  if (!Array.isArray(raw.withheld) || raw.withheld.some((item) => typeof item !== "string")) {
    throw new ContractError("human.withheld must be an array of strings");
  }

  return {
    version: 3,
    provenance: /** @type {HumanProvenance} */ (raw.provenance),
    generated_at: /** @type {string} */ (raw.generated_at),
    coverage_days: /** @type {number} */ (raw.coverage_days),
    sleep_window: {
      start: /** @type {string} */ (raw.sleep_window.start),
      end: /** @type {string} */ (raw.sleep_window.end),
    },
    hour_profile: hourProfile,
    slot_profile: slotProfile,
    withheld: /** @type {string[]} */ (raw.withheld),
  };
}
