# CLAUDE.md

部内大会運営アプリ（トーナメント表・総当たり表作成）の開発ルール。作業前に必ず読むこと。

## 1. アプリの目的と必須機能

部内大会の運営者が、参加者名簿から対戦表を作り、当日の結果入力・集計・掲示物出力までを1つのアプリで行えるようにする。

必須機能（すべて満たすこと）:

1. 参加人数に応じてトーナメント表と総当たり表を自動生成する
2. 参加者名・卓名を自由に編集できる
3. 使用卓数とシード人数を指定できる
4. トーナメントの結果入力で勝者を次ラウンドへ自動反映する
5. 試合結果を表の下部（結果一覧）に表示する
6. トーナメント表・総当たり表・試合結果・順位表を CSV と PNG で出力する
7. GitHub Pages で Web 版を公開する
8. Windows で起動できる `.exe` 版を作る

追加機能の採否は `PLAN.md`「追加機能の検討」に記録する。

任意機能として「共有」（運営が公開、閲覧者が閲覧・コメント）を持つ。必須機能 1〜8 は共有なしで完結させ、共有は無効でも壊れないこと。

## 2. 技術とプロジェクト構成

- 言語: JavaScript（ES2022, ES Modules）。フレームワークなし
- バンドル: esbuild（`src/` → `web/app.js`、IIFE 形式。`file://` でも動くようにするため）
- フォント: 本文 IBM Plex Sans JP・数える部分 IBM Plex Mono。`@fontsource`（開発用の依存）から、ビルドが `web/fonts/` にそろえる（外部の配信サービスは使わない。生成物はコミットしない）。PNG 出力も同じフォントで描く（SVG を読み取って canvas に直接描く。PLAN D58）
- デスクトップ版: Electron + electron-builder（Windows portable `.exe`）
- 共有サーバー: Cloudflare Workers + D1（`worker/`）。アプリ側は `fetch` のみで通信（実行時ライブラリ 0 を維持）
- テスト: Node 標準テストランナー（`node --test`）＋ Playwright（E2E）
- 公開: GitHub Actions → GitHub Pages（`web/` を配信）

```
src/core/      純粋ロジック（DOM非依存・Nodeでテスト可能）
  bracket.js   トーナメント生成・結果反映・順位
  bracketFit.js トーナメント表の最初の倍率（枠の幅と表の幅から決める）
  league.js    総当たり生成・日程・順位計算
  csv.js       CSV 生成・解析・文字コード判定
  exportData.js 出力用の表データ（CSV/PNG共通）
  state.js     大会データの初期値・検証・移行
  players.js   参加者・卓の編集と入力チェック
  edition.js   回（第2回大会など）・過去の回・大会名への「第N回」・共有に送る大きさの調整
  share.js     共有のコード・URL・コメント対象（純粋ロジック）
  matchFilter.js 総当たりの試合結果一覧の絞り込み（状態・回戦・卓・選手名）
  myMatch.js   「自分の試合」（選んだ選手の次の試合・成績・名前の選び方）
  leagueRounds.js 総当たりの「回戦ごと」表示（回戦のタブ・最初に開く回戦・休みの選手）と、選んだ選手の対戦の一覧
  report.js    閲覧者からの結果の報告（報告できる試合・検査・運営の承認での表への反映）
  qr.js        QRコードの生成（バイトモード・レベルM・バージョン1〜10。外部ライブラリなし）
  undo.js      「元に戻す」の履歴（最大20件・入力のまとめ・戻る操作の名前）
  undoLabel.js 戻る操作の名前（前後の大会データを比べて「結果の保存（No.3）」などと決める）
  guide.js     表が無い画面の案内（次にすることの文言・移動ボタン）
  attendance.js 当日の出欠（欠席の選手・不戦への反映）
  started.js   試合の「開始」（開始時刻の検証・経過分・進行中の反映）
  tableBoard.js 卓ごとの「進行中／空き／次」の一覧
  callView.js  呼び出し画面を別ウィンドウで開く URL（?view=call）の読み書き
  gridNav.js   表を矢印キーで動くときの次の位置（対戦表のマス・一覧の行。ローピング tabindex 用）
src/render/    SVG 生成（表示とPNG出力で共用。QRコードの SVG も）
  svgShapes.js PNG 出力用の SVG を、canvas に描く図形（rect・line・text）に読み取る（未対応の要素・属性はエラー）
src/ui/        画面（DOM 操作）
web/           配信ファイル（index.html, style.css, 生成物 app.js）
electron/      Electron メインプロセス
worker/        共有サーバー（src/index.js）。認証・コメント・大会データの保管。設定はルートの wrangler.jsonc
scripts/       ビルド補助（build.mjs・fonts.mjs・serve.mjs）
test/unit/     単体テスト
test/e2e/      E2E テスト（Playwright）。share.spec.js は共有 API を載せたサーバー（:4174）で実行
test/support/  テスト用の補助（D1 互換シムなど）
```

## 3. コーディング規約と開発ルール

- ロジックは `src/core` に置き、DOM を触らない。UI はロジックを呼ぶだけにする
- 状態は1つの大会データオブジェクト（`state`）で管理し、変更は core の関数で新しい値を作って置き換える
- トーナメントの後続ラウンドは「1回戦の配置＋各試合の結果」から毎回導出する（勝者を直接書き込まない）。結果修正後の整合性を保つため
- 参加者・卓は ID で参照する。名前を変えても対戦表が壊れないようにする
- 文字列は UTF-8。CSV 出力は BOM 付き UTF-8・CRLF（Excel で文字化けさせない）
- ユーザーに見える文言は日本語。コード内の識別子は英語
- 外部ランタイム依存を増やさない（実行時ライブラリは0個を維持）
- 回: 過去の回（`history`）は名簿・卓・設定・表・結果の写しで、読み取り専用。現在の回の番号は `history` の最大番号＋1。画面・出力に使う大会名は `eventTitle(state)`（`meta.title` を直接使わない）。過去の回の閲覧は store の読み取り専用の仕組みを使い、見ている間は保存・共有送信をしない
- 共有: 閲覧中は store を読み取り専用にし、この端末の自動保存を上書きしない。パスワード・トークンをログや画面に出さない。コメントは必ず HTML エスケープして表示する
- API トークンなどの秘密情報はリポジトリに書かない。`wrangler.jsonc` の D1 の ID は秘密ではない。共有サーバーは Cloudflare の Workers Builds が `main` から自動デプロイする（PR では「Workers Builds」のチェックが走る）
- フォーマット: 2スペースインデント、セミコロンあり、シングルクォート

## 4. 実装時に確認すべき事項

- 参加者 2〜128 人（総当たりは 2〜40 人）で生成できるか。奇数人数・2の累乗でない人数
- 不戦（bye）同士の対戦が発生しないか。シード上位から bye が割り当てられるか
- 結果を修正・取消したとき、矛盾する後続結果が確認のうえ消去されるか
- 引き分け不可（トーナメント）、スコアと勝者の矛盾、空欄・重複名の検出
- 日本語が CSV（Excel）・PNG・印刷で文字化けしないか
- 保存データの読み込みで不正ファイルを弾くか。古い形式の移行
- Web 版（file:// と https://）と Electron 版で同じ動作をするか
- 回: 次の回で名簿・卓・設定が引き継がれ表と結果が空になるか、過去の回が名簿の変更で変わらないか、過去の回を見ている間に現在の回が書き換わらないか、保存・読込で過去の回が残るか、古い形式のファイルを読めるか
- 共有: 閲覧者が結果を変更できないか、運営用パスワード変更・共有終了で古い運営トークンが無効になるか、閲覧にパスワードが要らないこと（共有コードを知っている人だけ入れる）、コメントの上限・制限、サーバー不達時の表示

## 5. テスト方針と完了条件

- `npm test`：単体テスト（core のロジック全般）
- `npm run test:e2e`：ビルド後の画面を Playwright で操作（生成・入力・出力・保存）
- ロジックを変更したら対応する単体テストを追加・更新する
- 不具合を直したら、再発を検出するテストを追加する
- 完了条件: `npm run build`・`npm test`・`npm run test:e2e` がすべて成功し、`TEST_REPORT.md` に結果を記録していること。未検証の項目は理由と共に「未検証」と明記する

## 6. Git・PR の運用

- 作業ブランチで開発し、`main` へは PR でマージする
- 大きな機能追加・設計変更は PR を作る。軽微な修正は PR 不要
- コミットは「計画」「ロジック」「UI」「出力」「配布」「ドキュメント」など意味の単位で分ける
- コミットメッセージは `種別: 要約`（例 `feat: トーナメントの結果反映`、`fix:`、`docs:`、`test:`、`build:`、`ci:`）
- ビルド生成物（`web/app.js`、`dist/`）はコミットしない
- PRは下書き（Draft）ではなく、通常のPRとして作成する

## 7. ドキュメントの更新ルール

| ファイル | 更新するタイミング |
| --- | --- |
| `PLAN.md` | 計画・優先順位・進捗が変わったとき。重要な設計判断（判断／選択肢／採用／理由） |
| `CHANGELOG.md` | 機能追加・変更・修正をコミットするとき |
| `TEST_REPORT.md` | テストを実行したとき（項目・結果・不具合と修正） |
| `TODO.md` | 未実装・既知の問題・制約・改善候補が増減したとき |
| `README.md` | 使い方・ビルド手順・公開方法が変わったとき |
| `docs/ui-plan-2.md` | 項目（N1〜N14）を実装したとき。その項目の見出しに「（実装済み）」を付ける |
| `docs/improvement-plan-3.md` | 項目（M1〜M30・A1〜A8）を実装・見送りしたとき。一覧の「状態」を直す |

問題が起きたら、原因と対応を `TEST_REPORT.md`（不具合）または `PLAN.md`（設計判断）に残す。

## 自動レビュー（Claude Code）

- PR を作成したら、作成した直後に、同じセッションで `pr-review` スキルを実行する。
- `pr-review` を自動で実行するのは、PR を作成した直後の1回だけ。すでに Open の PR に追加のコミットをプッシュしても、自動では実行しない（トークン節約のため。2026-12-02 の利用者の決定）。差分レビューは、利用者が `/pr-review` で頼んだときだけ実行する。
- レビューで見つかった指摘を、利用者の確認なしに自分で修正しない。修正は利用者が指示したときだけ行う。
- 手順は `.claude/skills/pr-review/SKILL.md`、視点は `.claude/agents/pr-review-*.md` を参照。

## Ownership
This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.

When you change anything beyond what the task asked for (merging duplicate code, renaming, moving files, fixing nearby bugs), list each of those changes separately in your final summary so I can check them in the diff.
