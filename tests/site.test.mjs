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

test("renders one cell per day for the uptime grid", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  const cells = page.match(/class="uptime-cell /g) ?? [];
  // 2 targets × 90 days
  assert.equal(cells.length, 180);
});

test("renders the human panel with a joke disclaimer and the withheld list", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /Yugo（人間）/);
  assert.match(page, /ジョーク枠/);
  assert.match(page, /これはジョークで、可用性を保証するものではありません。/);
  assert.match(page, /公開していないもの:/);
  assert.match(page, /class="band"/);
  assert.match(page, /定期メンテナンス/);
});

test("does not leak raw health measurements into the page", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.doesNotMatch(page, /心拍数[:：]\s*\d+/);
  assert.doesNotMatch(page, /steps/i);
  assert.doesNotMatch(page, /heart_?rate/i);
  assert.doesNotMatch(page, /latitude/i);
});

test("shows the measurement provenance instead of claiming realtime data", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /最終観測/);
  assert.match(page, /実データ未接続|Apple Watch 集計/);
  assert.doesNotMatch(page, /リアルタイムで計測/);
});
