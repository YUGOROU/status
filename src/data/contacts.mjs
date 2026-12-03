/**
 * 公開する連絡先。用途ごとに分ける。
 * - agent : Bot（公開エージェント）の稼働・障害に関する連絡先
 * - build : 私（人間）の status、ビルドやデータ経路に関する連絡先
 */
export const CONTACTS = {
  agent: { address: "agent@yugoito.dev", label: "Bot の稼働・障害" },
  build: { address: "build@yugoito.dev", label: "私の status・ビルド" },
};
