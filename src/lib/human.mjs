/**
 * 「私の status」の推定ロジック。
 *
 * 使うのは平均的な睡眠スケジュール（睡眠時間帯と、時間帯ごとの睡眠確率）だけ。
 * 「今なにをしているか」は推定しない。外出・在宅・移動などの行動は一切扱わない。
 * 表示はビルド時刻の JST 時と平均スケジュールの突き合わせで決まる。
 */
import { hourOfDay, timeLabel } from "./uptime.mjs";

/** @typedef {import("./contract.mjs").HourSleepPoint} HourSleepPoint */
/** @typedef {import("./contract.mjs").HumanFile} HumanFile */
/** @typedef {"asleep" | "awake" | "unknown"} ScheduleState */

const STATE_COPY = /** @type {Record<ScheduleState, { label: string, detail: string, tone: string }>} */ ({
  asleep: {
    label: "普段のスケジュールでは睡眠中",
    detail: "平均的な睡眠時間帯に入っています。返信は起床後になります。",
    tone: "asleep",
  },
  awake: {
    label: "普段のスケジュールでは起床時間帯",
    detail: "平均的な睡眠時間帯から外れています。何をしているかまでは推定しません。",
    tone: "awake",
  },
  unknown: {
    label: "スケジュール未集計",
    detail: "この時間帯の観測が足りず、睡眠スケジュールを出せません。",
    tone: "unknown",
  },
});

/**
 * HH:MM を分に直す。
 * @param {string} clock
 */
export function minutesOf(clock) {
  const [hour, minute] = clock.split(":").map(Number);
  return hour * 60 + minute;
}

/**
 * 睡眠時間帯の長さ（分）。日をまたぐ場合は折り返す。
 * @param {import("./contract.mjs").SleepWindow} window
 */
export function windowMinutes(window) {
  const start = minutesOf(window.start);
  const end = minutesOf(window.end);
  return ((end - start) % 1440 + 1440) % 1440;
}

/**
 * @param {number} minutes
 */
export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}分`;
  return rest === 0 ? `${hours}時間` : `${hours}時間${rest}分`;
}

/**
 * @param {HumanFile} human
 * @param {Date} now
 */
export function estimateHuman(human, now) {
  const hour = hourOfDay(now);
  const point = human.hour_profile[hour];
  const asleep = point.asleep;
  const state = point.observed === 0 ? "unknown" : asleep >= 0.5 ? "asleep" : "awake";
  const copy = STATE_COPY[state];
  const duration = windowMinutes(human.sleep_window);

  return {
    hour,
    hourLabel: `${String(hour).padStart(2, "0")}:00`,
    state,
    label: copy.label,
    detail: copy.detail,
    tone: copy.tone,
    confidence: state === "unknown" ? 0 : state === "asleep" ? asleep : 1 - asleep,
    sleepProbability: asleep,
    window: human.sleep_window,
    windowLabel: `${human.sleep_window.start}–${human.sleep_window.end}`,
    durationLabel: formatDuration(duration),
    next: nextTransition(human, state),
    schedule: scheduleBand(human),
  };
}

/**
 * 状態が切り替わる次の時刻（平均スケジュール上の境目）。
 * @param {HumanFile} human
 * @param {ScheduleState} current
 */
function nextTransition(human, current) {
  if (current === "unknown") return null;
  const target = current === "asleep" ? human.sleep_window.end : human.sleep_window.start;
  return {
    clock: target,
    state: current === "asleep" ? "awake" : "asleep",
    stateLabel: current === "asleep" ? "起床時間帯" : "睡眠時間帯",
  };
}

/** スケジュール帯の分解能（分）。バーの本数は 1440 / SLOT_MINUTES 本。 */
const SLOT_MINUTES = 15;

/**
 * 平均スケジュールを15分刻みの帯にする。実測の行動ではなく、確率の平均。
 * @param {HumanFile} human
 */
export function scheduleBand(human) {
  return human.slot_profile.map((point) => {
    const state = point.observed === 0 ? "unknown" : point.asleep >= 0.5 ? "asleep" : "awake";
    const minutes = point.slot * SLOT_MINUTES;
    const clock = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    return {
      slot: point.slot,
      slotLabel: clock,
      state,
      tone: state,
      confidence: state === "asleep" ? point.asleep : 1 - point.asleep,
    };
  });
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
      human.provenance === "health-export"
        ? "Apple Watch の睡眠記録（ローカル処理）"
        : "サンプル・スケジュール（実データ未接続）",
    coverageLabel: `${human.coverage_days} 泊分`,
  };
}

export { STATE_COPY };
