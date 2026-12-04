/** 監視の設定値。ここを変えると probe スクリプトと表示の両方が追従する。 */
export const MONITOR = {
  intervalMinutes: 15,
  retentionDays: 90,
  /**
   * これより古いチェックは 1 時間粒度へ圧縮する。15 分間隔のまま 90 日を保持すると
   * 2 ターゲットで 1.7 万件を超え、git とビルドの両方が重くなるため。
   */
  rawDays: 14,
  /** これ以上かかった正常応答は「遅い」とみなす（Modal は無通信時にゼロスケールするため）。 */
  slowMs: 5000,
  /** 90日グリッドの色分けしきい値（%）。 */
  levels: { operational: 99.9, degraded: 99.0, partial: 95.0 },
};

/** Apple Watch 集計と表示は日本時間に固定する（JST は夏時間なし）。 */
export const TIME_ZONE = "Asia/Tokyo";

/**
 * @param {Date} date
 * @returns {string} YYYY-MM-DD（TIME_ZONE 基準）
 */
export function dayKey(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * @param {Date} date
 * @returns {number} 0-23
 */
export function hourOfDay(date) {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hour12: false }).format(date),
  ) % 24;
}

/**
 * @param {Date} date
 * @param {{ withSeconds?: boolean }} [options]
 * @returns {string} 例 "14:05"
 */
export function timeLabel(date, options = {}) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(options.withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(date);
  return parts;
}

/**
 * @param {string} iso
 * @returns {string} 例 "12/3"
 */
export function dateLabel(iso) {
  const key = dayKey(new Date(iso));
  return `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
}

/**
 * @param {string} iso
 * @returns {string} 例 "12/3 14:05 JST"
 */
export function stampLabel(iso) {
  return `${dateLabel(iso)} ${timeLabel(new Date(iso))} JST`;
}

/**
 * 直近 days 日分の日付キーを古い順に返す。
 * @param {Date} now
 * @param {number} days
 */
export function dayWindows(now, days) {
  const windows = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getTime() - offset * 86_400_000);
    const key = dayKey(date);
    windows.push({
      key,
      label: `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`,
    });
  }
  return windows;
}

/**
 * @param {number[]} values
 * @param {number} ratio 0-1
 * @returns {number | null}
 */
export function percentile(values, ratio) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index];
}

/**
 * @param {number | null} uptime
 * @returns {"operational" | "degraded" | "partial" | "outage" | "nodata"}
 */
export function levelFromUptime(uptime) {
  if (uptime === null) return "nodata";
  if (uptime >= MONITOR.levels.operational) return "operational";
  if (uptime >= MONITOR.levels.degraded) return "degraded";
  if (uptime >= MONITOR.levels.partial) return "partial";
  return "outage";
}

/**
 * @typedef {{ key: string, label: string, total: number, ok: number, slow: number, uptime: number | null, level: string }} DayBucket
 * @typedef {{ id: string, uptime: { d1: number | null, d7: number | null, d30: number | null, d90: number | null }, total: number, ok: number, slow: number, days: DayBucket[], last: import("./contract.mjs").ProbeCheck | null, p95: number | null, median: number | null, level: string }} TargetSummary
 */

/**
 * 1ターゲット分の実測値を集計する。
 * @param {import("./contract.mjs").ProbeCheck[]} checks
 * @param {string} targetId
 * @param {{ now: Date, days?: number }} options
 * @returns {TargetSummary}
 */
export function summarizeTarget(checks, targetId, { now, days = MONITOR.retentionDays }) {
  const mine = checks.filter((check) => check.target === targetId);
  const windows = dayWindows(now, days);
  /** @type {Map<string, { total: number, ok: number, slow: number, ms: number[] }>} */
  const byDay = new Map(windows.map((window) => [window.key, { total: 0, ok: 0, slow: 0, ms: [] }]));

  let total = 0;
  let ok = 0;
  let slow = 0;
  const recentMs = [];
  const cutoff = now.getTime() - days * 86_400_000;

  for (const check of mine) {
    const at = new Date(check.at);
    if (at.getTime() < cutoff) continue;
    total += 1;
    const bucket = byDay.get(dayKey(at));
    if (bucket) {
      bucket.total += 1;
      if (check.ok) {
        bucket.ok += 1;
        if (check.ms !== null && check.ms >= MONITOR.slowMs) bucket.slow += 1;
      }
      if (check.ms !== null) bucket.ms.push(check.ms);
    }
    if (check.ok) ok += 1;
    if (check.ok && check.ms !== null && check.ms >= MONITOR.slowMs) slow += 1;
    if (check.ms !== null) recentMs.push(check.ms);
  }

  /** @param {number} windowDays */
  const uptimeSince = (windowDays) => {
    const from = now.getTime() - windowDays * 86_400_000;
    let total = 0;
    let up = 0;
    for (const check of mine) {
      if (new Date(check.at).getTime() < from) continue;
      total += 1;
      if (check.ok) up += 1;
    }
    return total === 0 ? null : (up / total) * 100;
  };

  const dayBuckets = windows.map((window) => {
    const bucket = byDay.get(window.key) ?? { total: 0, ok: 0, slow: 0, ms: [] };
    const uptime = bucket.total === 0 ? null : (bucket.ok / bucket.total) * 100;
    return {
      key: window.key,
      label: window.label,
      total: bucket.total,
      ok: bucket.ok,
      slow: bucket.slow,
      uptime,
      level: levelFromUptime(uptime),
    };
  });

  const last = mine.length > 0 ? mine[mine.length - 1] : null;
  const d1 = uptimeSince(1);
  const levelFromLast = last !== null && !last.ok ? "outage" : levelFromUptime(d1);

  return {
    id: targetId,
    uptime: { d1, d7: uptimeSince(7), d30: uptimeSince(30), d90: uptimeSince(90) },
    total,
    ok,
    slow,
    days: dayBuckets,
    last,
    p95: percentile(recentMs, 0.95),
    median: percentile(recentMs, 0.5),
    level: levelFromLast,
  };
}

/**
 * @typedef {{ target: string, startedAt: string, endedAt: string | null, durationMs: number | null, checks: number, status: number | null }} Incident
 * @typedef {{ target: string, startedAt: string, lastAt: number, status: number | null, checks: number }} OpenFailure
 */

/**
 * 連続した失敗チェックを1つのインシデントにまとめる。
 * 監視間隔の3倍以上空いた失敗は別インシデントとして扱う。
 * @param {import("./contract.mjs").ProbeCheck[]} checks
 * @param {{ intervalMinutes?: number }} [options]
 * @returns {Incident[]} 新しい順
 */
export function buildIncidents(checks, options = {}) {
  const interval = options.intervalMinutes ?? MONITOR.intervalMinutes;
  const gapLimit = interval * 3 * 60_000;
  /** @type {Incident[]} */
  const incidents = [];
  /** @type {Map<string, OpenFailure>} */
  const open = new Map();

  const sorted = [...checks].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const check of sorted) {
    const at = Date.parse(check.at);
    const current = open.get(check.target);
    if (!check.ok) {
      if (current && at - current.lastAt <= gapLimit) {
        current.checks += 1;
        current.lastAt = at;
        if (check.status !== null && check.status >= 500) current.status = check.status;
      } else {
        if (current) {
          incidents.push(closeIncident(current));
          open.delete(check.target);
        }
        open.set(check.target, {
          target: check.target,
          startedAt: check.at,
          lastAt: at,
          status: check.status,
          checks: 1,
        });
      }
      continue;
    }
    if (current) {
      incidents.push(closeIncident(current));
      open.delete(check.target);
    }
  }
  for (const current of open.values()) incidents.push(closeIncident(current));
  incidents.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return incidents;
}

/**
 * @param {OpenFailure} state
 * @returns {Incident}
 */
function closeIncident(state) {
  const started = Date.parse(state.startedAt);
  const ongoing = state.lastAt === started;
  return {
    target: state.target,
    startedAt: state.startedAt,
    endedAt: ongoing ? null : new Date(state.lastAt).toISOString(),
    durationMs: state.lastAt - started,
    checks: state.checks,
    status: state.status,
  };
}

/**
 * 日別の応答時間（p50 / p95）。
 * @param {import("./contract.mjs").ProbeCheck[]} checks
 * @param {string} targetId
 * @param {{ now: Date, days?: number }} options
 */
export function latencySeries(checks, targetId, { now, days = 30 }) {
  const windows = dayWindows(now, days);
  /** @type {Map<string, number[]>} */
  const byDay = new Map(windows.map((window) => [window.key, []]));
  for (const check of checks) {
    if (check.target !== targetId || check.ms === null) continue;
    const bucket = byDay.get(dayKey(new Date(check.at)));
    if (bucket) bucket.push(check.ms);
  }
  return windows.map((window) => {
    const values = byDay.get(window.key) ?? [];
    return {
      key: window.key,
      label: window.label,
      p50: percentile(values, 0.5),
      p95: percentile(values, 0.95),
      samples: values.length,
    };
  });
}

/**
 * @param {number | null} value
 * @param {number} [digits]
 */
export function formatPercent(value, digits = 3) {
  if (value === null) return "—";
  return `${value.toFixed(digits)}%`;
}

/**
 * @param {number | null} ms
 */
export function formatMs(ms) {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

/**
 * @param {number | null} ms
 */
export function formatDuration(ms) {
  if (ms === null) return "継続中";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)}分`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}時間` : `${hours}時間${rest}分`;
}

/**
 * 全体ステータスは「最も悪いコンポーネント」に合わせる。
 * @param {TargetSummary[]} summaries
 * @returns {"operational" | "degraded" | "partial" | "outage" | "nodata"}
 */
export function overallLevel(summaries) {
  const rank = { operational: 0, nodata: 1, degraded: 2, partial: 3, outage: 4 };
  /** @type {keyof rank} */
  let worst = "operational";
  for (const summary of summaries) {
    const level = /** @type {keyof rank} */ (summary.level);
    if (rank[level] > rank[worst]) worst = level;
  }
  return worst;
}

/**
 * 古いチェックを間引いて JSON の肥大を抑える。
 *
 * - rawDays 以内は計測間隔のまま残す
 * - それより古いものは 1 時間バケットにまとめる
 * - 同じバケットでは失敗を優先して残す（間引きで障害を隠さない）
 *
 * 同じ失敗を二重に記録してしまった場合の重複除去も兼ねる。
 *
 * @param {import("./contract.mjs").ProbeCheck[]} checks
 * @param {{ now?: Date, rawDays?: number, rawMinutes?: number, coarseMinutes?: number }} [options]
 * @returns {import("./contract.mjs").ProbeCheck[]} 古い順
 */
export function compactChecks(checks, options = {}) {
  const now = options.now ?? new Date();
  const rawDays = options.rawDays ?? MONITOR.rawDays;
  const rawMinutes = options.rawMinutes ?? MONITOR.intervalMinutes;
  const coarseMinutes = options.coarseMinutes ?? 60;
  const cutoff = now.getTime() - rawDays * 86_400_000;

  /** @type {Map<string, import("./contract.mjs").ProbeCheck>} */
  const kept = new Map();
  for (const check of checks) {
    const at = Date.parse(check.at);
    if (Number.isNaN(at)) continue;
    const size = (at >= cutoff ? rawMinutes : coarseMinutes) * 60_000;
    const key = `${check.target}|${Math.floor(at / size)}`;
    const previous = kept.get(key);
    if (!previous || prefersForBucket(check, previous)) kept.set(key, check);
  }
  return [...kept.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * 同じバケットに複数あるとき、どちらを残すか。失敗を優先し、失敗同士なら早い方、
 * 正常同士なら新しい方（鮮度のため）。
 * @param {import("./contract.mjs").ProbeCheck} candidate
 * @param {import("./contract.mjs").ProbeCheck} current
 */
function prefersForBucket(candidate, current) {
  if (candidate.ok !== current.ok) return !candidate.ok;
  return candidate.ok
    ? Date.parse(candidate.at) > Date.parse(current.at)
    : Date.parse(candidate.at) < Date.parse(current.at);
}
