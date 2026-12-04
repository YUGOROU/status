import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const DIST = new URL("../dist/", import.meta.url);
const built = existsSync(new URL("index.html", DIST));
const skip = built ? false : "run `npm run build` first";

/** @param {string} path */
async function html(path) {
  return readFile(new URL(path, DIST), "utf8");
}

const PAGES = [
  { path: "index.html", lang: "en", banner: /All systems operational|Some components|Partial degradation|Outage detected|Collecting monitor data/ },
  { path: "ja/index.html", lang: "ja", banner: /すべてのシステム|一部コンポーネント|一部で性能|障害を検知|監視データを収集中/ },
  { path: "zh/index.html", lang: "zh-Hans", banner: /所有系统运行正常|部分组件|部分性能|检测到故障|正在收集监控数据/ },
];

for (const page of PAGES) {
  test(`${page.path} renders the single-column layout in ${page.lang}`, { skip }, async () => {
    const body = await html(page.path);
    assert.match(body, new RegExp(`<html lang="${page.lang}">`));
    assert.match(body, /<title>status\.yugoito\.dev<\/title>/);
    assert.match(body, /class="brand" href="[^"]*"><svg class="arm-mark"/);
    assert.match(body, /<\/svg>status\.yugoito\.dev<\/a>/);
    assert.match(body, /class="banner (operational|degraded|partial|outage|nodata)"/);
    assert.match(body, page.banner);
    assert.match(body, /System status/);
    assert.match(body, /Contact Bot agent/);
    assert.match(body, /<summary>View incident history<\/summary>/);
  });

  test(`${page.path} lists two components and one human row with identical structure`, { skip }, async () => {
    const body = await html(page.path);
    assert.match(body, /Research Agent API/);
    assert.match(body, /yugoito\.dev/);
    assert.match(body, /Human Yugo Ito/);
    const rows = body.match(/class="row"/g) ?? [];
    assert.equal(rows.length, 3);
    const cells = body.match(/class="cell /g) ?? [];
    assert.equal(cells.length, 180 + 96);
    assert.doesNotMatch(body, /class="row-note"/, "the human row has no extra paragraph");
  });

  test(`${page.path} ends with the joke notice and both contact addresses`, { skip }, async () => {
    const body = await html(page.path);
    assert.match(body, /class="joke-notice"/);
    assert.match(body, /Joke site\./);
    assert.match(body, /mailto:agent@yugoito\.dev[^>]*>agent@yugoito\.dev</);
    assert.match(body, /mailto:build@yugoito\.dev[^>]*>build@yugoito\.dev</);
    assert.match(body, /class="lang-switch"/);
    assert.match(body, /Last checked|最終チェック|最后检查/);
  });
}

test("does not render the removed prose blocks", { skip }, async () => {
  for (const page of PAGES) {
    const body = await html(page.path);
    assert.doesNotMatch(body, /監視について|公開しない情報|監視を開始したばかり|記録されたインシデントはありません/);
    assert.doesNotMatch(body, /data\/probes\.json/);
    assert.doesNotMatch(body, /散歩/);
  }
});

test("links the three locales with hreflang alternates", { skip }, async () => {
  const body = await html("index.html");
  assert.match(body, /hreflang="ja" href="https:\/\/status\.yugoito\.dev\/ja\/"/);
  assert.match(body, /hreflang="zh-Hans" href="https:\/\/status\.yugoito\.dev\/zh\/"/);
  assert.match(body, /hreflang="en" href="https:\/\/status\.yugoito\.dev\/"/);
});

test("does not leak raw health measurements into any locale", { skip }, async () => {
  for (const page of PAGES) {
    const body = await html(page.path);
    assert.doesNotMatch(body, /心拍数[:：]\s*\d+/);
    assert.doesNotMatch(body, /heart_?rate/i);
    assert.doesNotMatch(body, /latitude/i);
    assert.doesNotMatch(body, /workout/i);
  }
});
