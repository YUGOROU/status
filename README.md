# status.yugoito.dev

yugoito.dev の公開ステータスページ。目的は2つ。

1. 公開連絡窓口（`agent@yugoito.dev`）への到達性を、外部からの実測監視で示すこと
2. 常駐Bot開発の実績として、稼働率とコールドスタートの推移を残すこと

そこに「私の status」をジョーク枠として併設している。使うのは Apple Watch の睡眠記録から
求めた**平均的な睡眠スケジュールだけ**で、「普段のスケジュールなら睡眠中」「起床時間帯」と表示する。
外出・在宅・移動といった具体的な行動は推定しない。

連絡先は用途で分ける。Bot の稼働・障害は `agent@yugoito.dev`、私の status とデータ経路は
`build@yugoito.dev`。

## 構成

```
src/data/copy.ts            3言語の文言（en / ja / zh）
src/components/StatusPage.astro  3言語共通のページ本体
src/pages/{index,ja/index,zh/index}.astro  ロケール別ルート
src/lib/contract.mjs        公開データの契約と検証（ビルド時に契約違反を落とす）
src/lib/uptime.mjs          稼働率・日別バケット・インシデント・百分位
src/lib/human.mjs           睡眠スケジュールからの状態推定（ビルド時刻で推定）
src/data/contacts.mjs       公開する連絡先（agent / build）
src/data/targets.mjs        監視対象の定義
scripts/probe.mjs           /healthz 等への実測 → data/probes.json へ追記
scripts/aggregate-health.mjs Apple Watch 書き出し → data/human.json へ集計
data/probes.json            実測値（Actions が10分ごとに追記）
data/human.json             平均睡眠時間帯と時間帯別の睡眠確率のみ
```

表示は完全な静的サイト。`npm run build` の時点のデータで描画し、Actions が
データを更新するたびに再ビルド・再デプロイする。

## 表示と言語

ページは「全体バナー・コンポーネント行（90日バー）・折りたたみの履歴」だけの1カラム構成。
文章は最小限にし、短い英語表記を基本にする（日本語UIでも `System status` `View incident history`
`Human Yugo Ito` のような短い英語をそのまま使う）。

- `/` 英語（既定）, `/ja/` 日本語, `/zh/` 簡体字
- 文言は `src/data/copy.ts` に集約。`hreflang` の代替リンクとフッターの言語切替を出す
- フッターに "Joke site. Service status is real data; human status is predicted based on past data."
  を明示し、連絡先を Agent / Human で分けて大きめに表示する

## 稼働率の計測

`scripts/probe.mjs` が `src/data/targets.mjs` の `probe` URL へ GET し、HTTP 状態と
応答時間を記録する。失敗も失敗として残す（監視が落ちても CI は落とさない）。

- 稼働率 = 成功した観測 / 全観測（24時間・7日・30日・90日）
- 5秒以上の正常応答は「遅延」として別集計する。Modal は無通信時にゼロスケールするため、
  コールドスタートは障害ではなく応答時間の問題として扱う
- 連続した失敗は、監視間隔の3倍以内の間隔でつながっているものを1インシデントにまとめる

常駐Bot（`pi-*` 系VM）が公開されたら `src/data/targets.mjs` に1件足すだけで、
監視・稼働率・インシデント・グラフがそのまま適用される。それまでは
yugoito.dev の質問回答Agent（`/healthz`）と静的サイトを実測している。

## 睡眠スケジュールの推定とプライバシー

`data/human.json`（契約は `src/lib/contract.mjs` の v3）が持つのは次の3つだけ。

```json
{
  "version": 3,
  "provenance": "health-export",
  "generated_at": "2026-12-03T05:00:00.000Z",
  "coverage_days": 358,
  "sleep_window": { "start": "00:10", "end": "07:20" },
  "hour_profile": [{ "hour": 0, "observed": 358, "asleep": 0.73 }],
  "slot_profile": [{ "slot": 0, "observed": 358, "asleep": 0.45 }],
  "withheld": ["..."]
}
```

- 平均の就寝・起床時刻（円周平均。日をまたぐ時刻でも破綻しない）
- 時間帯（0–23時）ごとの睡眠確率と、その母数になった泊数
- 15分刻み（`slot` は 0–95）の睡眠確率。バーの96本はここから描く
- 観測に使った泊数と鮮度

公開しないもの（`withheld` に列挙し、`parseHumanFile()` が強制）:

- 心拍・HRV・血中酸素などの生理指標
- 歩数・移動距離・ワークアウトの記録
- 日付ごとの就寝・起床時刻と睡眠時間
- 外出・在宅・移動などの具体的な行動の推定
- 位置情報・訪問履歴・端末識別子

集計スクリプトは睡眠記録（`HKCategoryTypeIdentifierSleepAnalysis` の Asleep 系）以外を
パース段階で捨てる。歩数やワークアウトを読まないので、「散歩している」のような
リアルタイムに近い行動推定は原理的に作れない。3時間未満の眠りは昼寝として平均から外し、
90分以上空いた区間は別の眠りとして扱う（昼寝が夜の就寝時刻を汚さないようにする）。

`parseHumanFile()` は未知のキーと、行動・生データらしきキー（`active`、`steps`、
`heart_rate`、`latitude`、`recent_24h` など）を検出した時点で例外にする。

### 集計の実行

```sh
# iPhone のヘルスケア → 書き出し → export.zip を Mac に置く
node scripts/aggregate-health.mjs ~/Downloads/export.zip

# 実データ未接続のサンプルで UI を確認する（明示的に --sample を渡す）
node scripts/aggregate-health.mjs --sample

git add data/human.json && git commit -m "chore(human): refresh sleep schedule"
```

直近の実データでは 10,012 件の睡眠記録から 358 泊分を採用し、睡眠時間帯は 00:10–07:20
になった。`sleep records` と `nights used` の件数は実行ログに出る。

`export.zip` は `.gitignore` 済み。zip からは `unzip -p` で標準出力へ流し、行単位で解析する
（生データをファイルとして複製しない）。心拍や歩数の生値は集計に使うだけで出力しない。

推定はビルド時刻の JST 時と、睡眠確率から行う（50%以上なら睡眠時間帯）。データが古くても
「今」の推定は出るが、`最終集計`・`データの出所`・`観測泊数` を必ず併記し、
サンプルデータのときは「実データ未接続」と明示する。

## ローカル確認

```sh
npm ci
npm run probe          # 実測して data/probes.json を更新
npm run check          # astro check（型・テンプレート）
npm run test           # 契約・集計・インシデント・推定の単体テスト
npm run test:site      # ビルドして HTML まで検証
npm run dev            # http://localhost:4321
```

## 公開

`GitHub Pages`（`status.yugoito.dev`）を想定している。

1. リポジトリを `main` に push する
2. Settings → Pages → Source を `GitHub Actions` にする
3. DNS に `status` の CNAME を `yugorou.github.io` へ向ける
4. `public/CNAME` は `status.yugoito.dev` を指している

`.github/workflows/status.yml` は cron 実行時に実測 → コミット → ビルド → デプロイまでを
1回の実行で完結させる（`GITHUB_TOKEN` の push は他のワークフローを起動しないため）。
