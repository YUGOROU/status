/**
 * 監視対象の定義。probe スクリプトと表示の両方がこのファイルを参照する。
 */

/** @typedef {{ id: string, name: string, description: string, group: "agents" | "sites", url: string, probe: string, note?: string }} Target */

/** @type {Target[]} */
export const TARGETS = [
  {
    id: "research-agent",
    name: "Research Agent API",
    description: "agent@yugoito.dev あての公開連絡窓口。サイト内の質問回答と /healthz を提供します。",
    group: "agents",
    url: "https://yugorou--yugoito-research-agent-web.modal.run",
    probe: "https://yugorou--yugoito-research-agent-web.modal.run/healthz",
    note: "Modal 上でゼロスケール動作するため、無通信時間のあとはコールドスタートを伴います。",
  },
  {
    id: "site",
    name: "yugoito.dev",
    description: "研究ノートと Playground を配信する静的サイト（GitHub Pages）。",
    group: "sites",
    url: "https://yugoito.dev/",
    probe: "https://yugoito.dev/",
  },
];

export const GROUP_LABELS = {
  agents: "公開エージェント",
  sites: "公開サイト",
  human: "人間（ジョーク枠）",
};

/** @param {string} id */
export function targetById(id) {
  return TARGETS.find((target) => target.id === id) ?? null;
}
