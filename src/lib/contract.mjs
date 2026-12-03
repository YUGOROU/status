/**
 * 公開データの契約。ビルド時に検証し、契約違反はビルド失敗にする。
 *
 * probes.json  : 監視スクリプト（GitHub Actions cron）が追記する実測値。
 * human.json   : Mac 上で Apple Watch の書き出しを集計した結果。生データは含めない。
 *
 * human.json の公開範囲は意図的に狭い。時間帯別の確率と直近24時間の状態だけを持ち、
 * 日付別の記録・心拍・歩数・睡眠時間・座標・端末情報は決して書き出さない。
 * assertHumanFile() がその不変条件を実行時に強制する。
 */

/** @typedef {{ target: string, at: string, ok: boolean, status: number | null, ms: number | null, detail?: string }} ProbeCheck */
/** @typedef {{ version: number, interval_minutes: number, checks: ProbeCheck[] }} ProbeFile */
/** @typedef {{ hour: number, observed: number, asleep: number, active: number }} HourProfilePoint */
/** @typedef {{ local_hour: number, state: HumanState, confidence: number }} RecentHour */
/** @typedef {{ days: number, from: string, to: string }} Coverage */
/** @typedef {{ version: number, provenance: HumanProvenance, generated_at: string, coverage: Coverage, hour_profile: HourProfilePoint[], recent_24h: RecentHour[], withheld: string[] }} HumanFile */
/** @typedef {"asleep" | "active" | "awake" | "unknown"} HumanState */
/** @typedef {"health-export" | "sample-timetable"} HumanProvenance */

export class ContractError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "ContractError";
  }
}

export const HUMAN_STATES = /** @type {const} */ (["asleep", "active", "awake", "unknown"]);
const PROVENANCES = /** @type {const} */ (["health-export", "sample-timetable"]);

/** 心拍・歩数・座標など、公開しない値を示す名前。集計 JSON に現れたら失敗させる。 */
const FORBIDDEN_KEY = /(heart|hrv|steps?|cadence|distance|latitude|longitude|coordinate|altitude|weight|body|device|serial|uuid|sleep_seconds|calorie|temperature|spo2|oxygen|blood)/i;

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
function assertDay(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ContractError(`${label} must be a YYYY-MM-DD day`);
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
 * 再帰的に禁止キーを探す。集計ファイルに生の測定値が紛れ込むのを防ぐ最後の砦。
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
      throw new ContractError(`${path}.${key} looks like raw health data; it must not be published`);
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
  const allowedTopLevel = new Set(["version", "provenance", "generated_at", "coverage", "hour_profile", "recent_24h", "withheld"]);
  for (const key of Object.keys(raw)) {
    if (!allowedTopLevel.has(key)) throw new ContractError(`human.${key} is not part of the published contract`);
  }
  assertNoRawHealthData(raw);
  if (raw.version !== 1) throw new ContractError("human.version must be 1");
  if (!PROVENANCES.includes(/** @type {any} */ (raw.provenance))) {
    throw new ContractError(`human.provenance must be one of ${PROVENANCES.join(", ")}`);
  }
  assertIsoDate(raw.generated_at, "human.generated_at");

  assertObject(raw.coverage);
  const coverage = raw.coverage;
  if (typeof coverage.days !== "number" || !Number.isInteger(coverage.days) || coverage.days < 0) {
    throw new ContractError("human.coverage.days must be a non-negative integer");
  }
  assertDay(coverage.from, "human.coverage.from");
  assertDay(coverage.to, "human.coverage.to");

  if (!Array.isArray(raw.hour_profile) || raw.hour_profile.length !== 24) {
    throw new ContractError("human.hour_profile must have exactly 24 entries");
  }
  const hourProfile = raw.hour_profile.map((point, index) => {
    assertObject(point);
    if (point.hour !== index) throw new ContractError(`human.hour_profile[${index}].hour must be ${index}`);
    if (typeof point.observed !== "number" || !Number.isInteger(point.observed) || point.observed < 0) {
      throw new ContractError(`human.hour_profile[${index}].observed must be a non-negative integer`);
    }
    assertProbability(point.asleep, `human.hour_profile[${index}].asleep`);
    assertProbability(point.active, `human.hour_profile[${index}].active`);
    const asleep = /** @type {number} */ (point.asleep);
    const active = /** @type {number} */ (point.active);
    if (asleep + active > 1.0001) {
      throw new ContractError(`human.hour_profile[${index}] rates must sum to at most 1`);
    }
    return /** @type {HourProfilePoint} */ ({
      hour: index,
      observed: /** @type {number} */ (point.observed),
      asleep,
      active,
    });
  });

  if (!Array.isArray(raw.recent_24h)) throw new ContractError("human.recent_24h must be an array");
  const recent = raw.recent_24h.map((entry, index) => {
    assertObject(entry);
    const where = `human.recent_24h[${index}]`;
    const keys = Object.keys(entry);
    for (const key of keys) {
      if (!["local_hour", "state", "confidence"].includes(key)) {
        throw new ContractError(`${where}.${key} is not part of the published contract`);
      }
    }
    if (typeof entry.local_hour !== "number" || !Number.isInteger(entry.local_hour) || entry.local_hour < 0 || entry.local_hour > 23) {
      throw new ContractError(`${where}.local_hour must be an integer 0-23`);
    }
    if (!HUMAN_STATES.includes(/** @type {any} */ (entry.state))) {
      throw new ContractError(`${where}.state must be one of ${HUMAN_STATES.join(", ")}`);
    }
    assertProbability(entry.confidence, `${where}.confidence`);
    return /** @type {RecentHour} */ ({
      local_hour: /** @type {number} */ (entry.local_hour),
      state: /** @type {HumanState} */ (entry.state),
      confidence: /** @type {number} */ (entry.confidence),
    });
  });
  if (recent.length !== 24) throw new ContractError("human.recent_24h must cover exactly 24 hours");

  if (!Array.isArray(raw.withheld) || raw.withheld.some((item) => typeof item !== "string")) {
    throw new ContractError("human.withheld must be an array of strings");
  }

  return {
    version: 1,
    provenance: /** @type {HumanProvenance} */ (raw.provenance),
    generated_at: /** @type {string} */ (raw.generated_at),
    coverage: {
      days: /** @type {number} */ (coverage.days),
      from: /** @type {string} */ (coverage.from),
      to: /** @type {string} */ (coverage.to),
    },
    hour_profile: hourProfile,
    recent_24h: recent,
    withheld: /** @type {string[]} */ (raw.withheld),
  };
}
