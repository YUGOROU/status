import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const DIST = new URL("../dist/index.html", import.meta.url);
const built = existsSync(DIST);

async function html() {
  return readFile(DIST, "utf8");
}

test("renders the overall status hero and component list", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /<html lang="ja">/);
  assert.match(page, /<title>yugoito\.dev status/);
  assert.match(page, /class="hero level-(operational|degraded|partial|outage|nodata)"/);
  assert.match(page, /Research Agent API/);
  assert.match(page, /yugoito\.dev/);
  assert.match(page, /公開エージェント/);
  assert.match(page, /公開サイト/);
});

test("renders one cell per day for the uptime grid", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  const cells = page.match(/class="uptime-cell /g) ?? [];
  // 2 targets × 90 days
  assert.equal(cells.length, 180);
});

test("renders the human panel from the average sleep schedule", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  assert.match(page, /Yugo（人間）/);
  assert.match(page, /ジョーク枠/);
  assert.match(page, /これはジョークで、可用性を保証するものではありません。/);
  assert.match(page, /公開していないもの:/);
  assert.match(page, /睡眠時間帯/);
  assert.match(page, /平均睡眠時間/);
  assert.match(page, /定期メンテナンス/);
  const band = page.match(/class="band-cell /g) ?? [];
  assert.equal(band.length, 24);
});

test("never predicts concrete behavior such as being out of the house", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  assert.doesNotMatch(page, /散歩/);
  assert.doesNotMatch(page, /外出している|在宅している|家を空け/);
  assert.doesNotMatch(page, /移動中/);
});

test("does not leak raw health measurements into the page", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  assert.doesNotMatch(page, /心拍数[:：]\s*\d+/);
  assert.doesNotMatch(page, /steps/i);
  assert.doesNotMatch(page, /heart_?rate/i);
  assert.doesNotMatch(page, /latitude/i);
  assert.doesNotMatch(page, /workout/i);
});

test("routes each contact address to its own subject", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  assert.match(page, /mailto:agent@yugoito\.dev/);
  assert.match(page, /mailto:build@yugoito\.dev/);
  // Bot 側のコンポーネント見出しの説明には agent@ を出す
  assert.match(page, /agent@yugoito\.dev あての公開連絡窓口/);
});

test("shows measurement provenance instead of claiming realtime data", { skip: built ? false : "npm run build first" }, async () => {
  const page = await html();
  assert.match(page, /最終観測/);
  assert.match(page, /実データ未接続|Apple Watch の睡眠記録/);
  assert.doesNotMatch(page, /リアルタイムで計測/);
});
