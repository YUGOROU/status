import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const DIST = new URL("../dist/index.html", import.meta.url);
const built = existsSync(DIST);

async function html() {
  return readFile(DIST, "utf8");
}

test("renders a single-column status page with a banner", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /<html lang="ja">/);
  assert.match(page, /<title>yugoito\.dev status<\/title>/);
  assert.match(page, /class="banner (operational|degraded|partial|outage|nodata)"/);
  assert.match(page, /<h2 id="status-title">System status<\/h2>/);
  assert.match(page, /直近90日/);
});

test("lists every monitored component and the human row in one list", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /Research Agent API/);
  assert.match(page, /yugoito\.dev/);
  assert.match(page, /Yugo（人間）/);
  assert.match(page, /uptime/);
  const rows = page.match(/class="row"/g) ?? [];
  assert.equal(rows.length, 3, "2 monitored components + 1 human row");
});

test("keeps the detail view collapsed behind a summary", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /<details class="more">/);
  assert.match(page, /<summary>履歴と詳細<\/summary>/);
  assert.doesNotMatch(page, /<details class="more" open/);
});

test("renders 90 day cells per monitored component plus a 24 hour schedule strip", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  const cells = page.match(/class="cell /g) ?? [];
  assert.equal(cells.length, 180 + 24);
});

test("never predicts concrete behavior such as being out of the house", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /行動は推定しません/);
  assert.doesNotMatch(page, /散歩/);
  assert.doesNotMatch(page, /外出している|在宅している|家を空け/);
  assert.doesNotMatch(page, /移動中/);
});

test("does not leak raw health measurements into the page", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.doesNotMatch(page, /心拍数[:：]\s*\d+/);
  assert.doesNotMatch(page, /steps/i);
  assert.doesNotMatch(page, /heart_?rate/i);
  assert.doesNotMatch(page, /latitude/i);
  assert.doesNotMatch(page, /workout/i);
});

test("routes each contact address to its own subject", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /mailto:agent@yugoito\.dev/);
  assert.match(page, /mailto:build@yugoito\.dev/);
});

test("shows measurement provenance instead of claiming realtime data", { skip: built ? false : "run `npm run build` first" }, async () => {
  const page = await html();
  assert.match(page, /最終チェック/);
  assert.match(page, /実データ未接続|Apple Watch の睡眠記録/);
  assert.doesNotMatch(page, /リアルタイムで計測/);
});
