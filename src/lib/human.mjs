/**
 * 「私の status」の推定ロジック。
 *
 * 公開データ（human.json）は時間帯別の確率と直近24時間の状態だけなので、
 * 「今どうしているか」はビルド時刻から都度推定する。リアルタイム性は持たない。
 */
import { hourOfDay, timeLabel } from "./uptime.mjs";

/** @typedef {import("./contract.mjs").HourProfilePoint} HourProfilePoint */
/** @typedef {import("./contract.mjs").HumanFile} HumanFile */
/** @typedef {import("./contract.mjs").HumanState} HumanState */

const STATE_COPY = {
  asleep: {
    label: "推定: 睡眠中",
    detail: "普段のスケジュール上は睡眠時間帯です。応答は翌朝になります。",
    tone: "asleep",
  },
  active: {
    label: "推定: 散歩中",
    detail: "普段の生活リズム上、散歩している可能性が高い時間帯です。",
    tone: "active",
  },
  awake: {
    label: "推定: 起きています",
    detail: "普段のリズム上、起きている可能性が高い時間帯です。",
    tone: "awake",
  },
  unknown: {
    label: "データなし",
    detail: "この時間帯の観測が足りず、状態を推定できません。",
    tone: "unknown",
  },
};

/**
 * @param {HourProfilePoint} point
 * @returns {{ state: HumanState, probability: number }}
 */
function dominantState(point) {
  if (point.observed === 0) return { state: "unknown", probability: 0 };
  const awake = Math.max(0, 1 - point.asleep - point.active);
  const candidates = /** @type {[HumanState, number][]} */ ([
    ["asleep", point.asleep],
    ["active", point.active],
    ["awake", awake],
  ]);
  candidates.sort((a, b) => b[1] - a[1]);
  return { state: candidates[0][0], probability: candidates[0][1] };
}

/**
 * @param {HumanFile} human
 * @param {Date} now
 */
export function estimateHuman(human, now) {
  const hour = hourOfDay(now);
  const point = human.hour_profile[hour];
  const { state, probability } = dominantState(point);
  const copy = STATE_COPY[state];
  const transition = nextTransition(human, hour);

  return {
    hour,
    hourLabel: `${String(hour).padStart(2, "0")}:00`,
    state,
    label: copy.label,
    detail: copy.detail,
    tone: copy.tone,
    confidence: probability,
    observed: point.observed,
    awakeProbability: Math.max(0, 1 - point.asleep),
    next: transition,
    maintenance: maintenanceWindow(human),
    /** 毎時点の確率（24時間バンド表示用） */
    profile: human.hour_profile.map((entry, index) => ({
      hour: index,
      ...dominantState(entry),
      observed: entry.observed,
      asleep: entry.asleep,
      active: entry.active,
    })),
  };
}

/**
 * 状態が切り替わる次の時刻を探す（最大24時間先）。
 * @param {HumanFile} human
 * @param {number} currentHour
 */
function nextTransition(human, currentHour) {
  const currentState = dominantState(human.hour_profile[currentHour]).state;
  for (let step = 1; step <= 24; step += 1) {
    const hour = (currentHour + step) % 24;
    const point = human.hour_profile[hour];
    const { state } = dominantState(point);
    if (point.observed === 0) continue;
    if (state !== currentState) {
      return {
        hour,
        label: `${String(hour).padStart(2, "0")}:00`,
        state,
        stateLabel: STATE_COPY[state].label.replace("推定: ", ""),
        inHours: step,
      };
    }
  }
  return null;
}

/**
 * 睡眠確率が高い連続時間帯を「定期メンテナンス窓」として提示する。
 * @param {HumanFile} human
 */
function maintenanceWindow(human) {
  /** @param {number} hour */
  const isSleep = (hour) => {
    const point = human.hour_profile[hour];
    return point.observed > 0 && point.asleep >= 0.6;
  };
  const hours = Array.from({ length: 24 }, (_, hour) => hour).filter(isSleep);
  if (hours.length === 0) return null;
  // 環状に連続している範囲を探し、最長のものを採用する
  let best = { start: hours[0], length: 1 };
  let current = { start: hours[0], length: 1 };
  for (let i = 1; i < hours.length; i += 1) {
    if (hours[i] === hours[i - 1] + 1) {
      current.length += 1;
    } else {
      if (current.length > best.length) best = current;
      current = { start: hours[i], length: 1 };
    }
  }
  if (current.length > best.length) best = current;
  // 日をまたぐ窓（23時と0時の両方が睡眠）は 23:00–07:00 のように開始を前に伸ばす
  const start = isSleep(23) && isSleep(0) ? 24 - countTrailingSleep(hours) : best.start;
  const end = (start + best.length) % 24;
  return {
    label: `${String(start % 24).padStart(2, "0")}:00–${String(end).padStart(2, "0")}:00`,
    hours: best.length,
  };
}

/**
 * 23時から遡って連続する睡眠時間の個数を数える（日跨ぎ窓の開始時刻を決めるため）。
 * @param {number[]} sleepHours
 */
function countTrailingSleep(sleepHours) {
  const set = new Set(sleepHours);
  let count = 0;
  for (let hour = 23; hour >= 0 && set.has(hour); hour -= 1) count += 1;
  return count;
}

/**
 * 24時間バンド用に、各時間の推定状態を並べる（古い→新しい）。
 * @param {HumanFile} human
 */
export function recentBand(human) {
  return human.recent_24h.map((entry) => ({
    hourLabel: `${String(entry.local_hour).padStart(2, "0")}:00`,
    state: entry.state,
    confidence: entry.confidence,
    tone: STATE_COPY[entry.state].tone,
  }));
}

/**
 * 「データの鮮度」表示。集計が古いほど注意喚起する。
 * @param {HumanFile} human
 * @param {Date} now
 */
export function freshness(human, now) {
  const generated = new Date(human.generated_at);
  const days = Math.floor((now.getTime() - generated.getTime()) / 86_400_000);
  return {
    generatedLabel: `${generated.toISOString().slice(0, 10)} ${timeLabel(generated)} JST`,
    ageDays: days,
    stale: days > 30,
    provenance: human.provenance,
    provenanceLabel:
      human.provenance === "health-export" ? "Apple Watch 集計（ローカル処理）" : "サンプル・スケジュール（実データ未接続）",
    coverageLabel: `${human.coverage.from} 〜 ${human.coverage.to} の ${human.coverage.days} 日分`,
  };
}

export { STATE_COPY };
