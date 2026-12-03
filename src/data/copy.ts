/**
 * 3言語の文言。基本は短い英語で、日本語・中国語でも短い英語表記をそのまま使う箇所がある。
 * 追加・変更はこのファイルだけで完結させ、ページ側は COPY[locale] を参照する。
 */

export type Locale = "en" | "ja" | "zh";

export const LOCALES: Locale[] = ["en", "ja", "zh"];

export const HTML_LANG: Record<Locale, string> = { en: "en", ja: "ja", zh: "zh-Hans" };

export function pathFor(locale: Locale): string {
  return locale === "en" ? "/" : `/${locale}/`;
}

type BannerKey = "operational" | "degraded" | "partial" | "outage" | "nodata";
type HumanState = "asleep" | "awake" | "unknown";

export interface Copy {
  brand: string;
  title: string;
  description: string;
  langSwitch: string;
  contactCta: string;
  banner: Record<BannerKey, { title: string; body: string }>;
  sectionTitle: string;
  sectionMeta: string;
  barStart: string;
  barEnd: string;
  humanName: string;
  humanState: Record<HumanState, string>;
  humanSleep: (percent: number) => string;
  detailsSummary: string;
  latencyTitle: string;
  latency: {
    p95: string;
    median: string;
    threshold: string;
    empty: string;
    latest: (label: string, value: string, samples: number) => string;
  };
  incidentTitle: (name: string) => string;
  incidentBody: (checks: number, status: number | string, duration: string) => string;
  lastChecked: (time: string) => string;
  jokeNotice: string;
  contacts: { agent: string; human: string };
}

const BRAND = "status.yugoito.dev";
const CONTACT_CTA = "Contact Bot agent";
const DETAILS_SUMMARY = "View incident history";
const HUMAN_NAME = "Human Yugo Ito";

export const COPY: Record<Locale, Copy> = {
  en: {
    brand: BRAND,
    title: BRAND,
    description: "Service status for yugoito.dev, measured by an external monitor.",
    langSwitch: "Language",
    contactCta: CONTACT_CTA,
    banner: {
      operational: { title: "All systems operational", body: "We're not aware of any issues affecting our systems." },
      degraded: { title: "Some components are responding slowly", body: "Requests are served, but response times are longer than usual." },
      partial: { title: "Partial degradation", body: "Some checks are failing." },
      outage: { title: "Outage detected", body: "Contact agent@yugoito.dev." },
      nodata: { title: "Collecting monitor data", body: "The external monitor just started." },
    },
    sectionTitle: "System status",
    sectionMeta: "Last 90 days",
    barStart: "90 days ago",
    barEnd: "Today",
    humanName: HUMAN_NAME,
    humanState: { asleep: "Asleep", awake: "Awake", unknown: "Unknown" },
    humanSleep: (percent) => `Asleep ${percent}%`,
    detailsSummary: DETAILS_SUMMARY,
    latencyTitle: "Response time · last 30 days",
    latency: {
      p95: "p95",
      median: "median",
      threshold: "slow threshold",
      empty: "No response time samples yet.",
      latest: (label, value, samples) => `${label} p95 ${value} (${samples} samples)`,
    },
    incidentTitle: (name) => `${name} did not respond`,
    incidentBody: (checks, status, duration) => `${checks} checks failed (HTTP ${status}) · recovered in ${duration}`,
    lastChecked: (time) => `Last checked ${time} JST`,
    jokeNotice: "Joke site. Service status is real data; human status is predicted based on past data.",
    contacts: { agent: "Agent", human: "Human" },
  },
  ja: {
    brand: BRAND,
    title: BRAND,
    description: "yugoito.dev の稼働状況。外部監視による実測値です。",
    langSwitch: "Language",
    contactCta: CONTACT_CTA,
    banner: {
      operational: { title: "すべてのシステムは正常に稼働しています", body: "現在把握している問題はありません。" },
      degraded: { title: "一部コンポーネントで応答が遅れています", body: "機能は利用できますが、応答時間が平常より長い観測があります。" },
      partial: { title: "一部で性能が低下しています", body: "監視の一部が失敗しています。" },
      outage: { title: "障害を検知しています", body: "連絡は agent@yugoito.dev へ。" },
      nodata: { title: "監視データを収集中です", body: "外部監視を開始したばかりです。" },
    },
    sectionTitle: "System status",
    sectionMeta: "直近90日",
    barStart: "90日前",
    barEnd: "今日",
    humanName: HUMAN_NAME,
    humanState: { asleep: "睡眠中", awake: "起床中", unknown: "未集計" },
    humanSleep: (percent) => `睡眠 ${percent}%`,
    detailsSummary: DETAILS_SUMMARY,
    latencyTitle: "応答時間 · 直近30日",
    latency: {
      p95: "p95",
      median: "median",
      threshold: "遅延しきい値",
      empty: "応答時間のサンプルはまだありません。",
      latest: (label, value, samples) => `${label} は p95 ${value}（${samples} サンプル）`,
    },
    incidentTitle: (name) => `${name} が応答しませんでした`,
    incidentBody: (checks, status, duration) => `${checks} 回の観測で失敗（HTTP ${status}）· ${duration} で復旧`,
    lastChecked: (time) => `最終チェック ${time} JST`,
    jokeNotice: "Joke site. サービスの status は実測、人間の status は過去データからの推定です。",
    contacts: { agent: "Agent", human: "Human" },
  },
  zh: {
    brand: BRAND,
    title: BRAND,
    description: "yugoito.dev 的服务状态，由外部监控实测。",
    langSwitch: "Language",
    contactCta: CONTACT_CTA,
    banner: {
      operational: { title: "所有系统运行正常", body: "目前未发现影响系统的问题。" },
      degraded: { title: "部分组件响应缓慢", body: "服务可用，但响应时间比平时更长。" },
      partial: { title: "部分性能下降", body: "部分监控检查失败。" },
      outage: { title: "检测到故障", body: "请联系 agent@yugoito.dev。" },
      nodata: { title: "正在收集监控数据", body: "外部监控刚刚启动。" },
    },
    sectionTitle: "System status",
    sectionMeta: "最近 90 天",
    barStart: "90 天前",
    barEnd: "今天",
    humanName: HUMAN_NAME,
    humanState: { asleep: "睡眠中", awake: "清醒中", unknown: "未统计" },
    humanSleep: (percent) => `睡眠 ${percent}%`,
    detailsSummary: DETAILS_SUMMARY,
    latencyTitle: "响应时间 · 最近 30 天",
    latency: {
      p95: "p95",
      median: "median",
      threshold: "延迟阈值",
      empty: "暂无响应时间样本。",
      latest: (label, value, samples) => `${label} p95 ${value}（${samples} 个样本）`,
    },
    incidentTitle: (name) => `${name} 无响应`,
    incidentBody: (checks, status, duration) => `${checks} 次检查失败（HTTP ${status}）· ${duration} 后恢复`,
    lastChecked: (time) => `最后检查 ${time} JST`,
    jokeNotice: "Joke site. 服务状态为实测数据，个人状态基于过往数据推测。",
    contacts: { agent: "Agent", human: "Human" },
  },
};

export function copyFor(locale: Locale): Copy {
  return COPY[locale] ?? COPY.en;
}
