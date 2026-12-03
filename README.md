# status.yugoito.dev

yugoito.dev の公開ステータスページ。目的は2つ。

1. 公開連絡窓口（`agent@yugoito.dev`）への到達性を、外部からの実測監視で示すこと
2. 常駐Bot開発の実績として、稼働率とコールドスタートの推移を残すこと

そこに「私の status」をジョーク枠として併設している。Apple Watch の蓄積データから
生活リズムを推定し、「普段のスケジュールなら睡眠中」「この時間なら散歩中」と表示する。

## 構成

```
src/lib/contract.mjs        公開データの契約と検証（ビルド時に契約違反を落とす）
src/lib/uptime.mjs          稼働率・日別バケット・インシデント・百分位
src/lib/human.mjs           生活リズムからの状態推定（ビルド時刻で推定）
src/data/targets.mjs        監視対象の定義
scripts/probe.mjs           /healthz 等への実測 → data/probes.json へ追記
scripts/aggregate-health.mjs Apple Watch 書き出し → data/human.json へ集計
data/probes.json            実測値（Actions が10分ごとに追記）
data/human.json             時間帯別確率と直近24時間の状態のみ
```

表示は完全な静的サイト。`npm run build` の時点のデータで描画し、Actions が
データを更新するたびに再ビルド・再デプロイする。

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

## 生活リズムの推定とプライバシー

公開するのは次の2つだけ。

- 時間帯（0–23時）ごとの睡眠確率・活動確率と観測日数
- 直近24時間、1時間ごとの推定状態と確信度

公開しないもの（`data/human.json` の `withheld` と `src/lib/contract.mjs` が強制）:

- 心拍・HRV・血中酸素などの生理指標
- 歩数・移動距離・消費カロリーの生値
- 日付ごとの睡眠時間や起床時刻
- 位置情報・訪問履歴・端末識別子

`parseHumanFile()` は未知のキーと生データらしきキー（`heart_rate`、`steps`、`latitude` など）を
検出した時点で例外にする。集計スクリプトも書き込み前にこの検証を通す。

### 集計の実行

```sh
# iPhone のヘルスケア → 書き出し → export.zip を Mac に置く
node scripts/aggregate-health.mjs ~/Downloads/export.zip

# 実データ未接続のサンプルで UI を確認する
node scripts/aggregate-health.mjs --sample

git add data/human.json && git commit -m "chore(human): refresh activity profile"
```

`export.zip` は `.gitignore` 済み。zip からは `unzip -p` で標準出力へ流し、行単位で解析する
（生データをファイルとして複製しない）。心拍や歩数の生値は集計に使うだけで出力しない。

推定はビルド時刻の JST 時と、時間帯別確率から行う。データが古くても「今」の推定は出るが、
`最終集計` と `データの出所` を必ず併記する。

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
