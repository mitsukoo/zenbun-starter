# 文庫スターター

自分の原稿から、日本語の部分一致検索と読書画面を備えた静的サイトを作れます。編集用のSQLiteと管理画面は自分のPCで使い、読者には静的な本文と索引を配信します。

**v1.1.0**　[構築・運用マニュアル](https://mitsukoo.github.io/zenbun-manual/)　[小さな実習サイト](https://mitsukoo.github.io/zenbun-manual/example/site/)　[実証サイト・AWS](https://zenbun.kbdb.dev/)　[実証サイト・Cloudflare](https://zenbun2.kbdb.dev/)

## 以前の版から更新する

v1.1.0 から、作品に変更がなくても検索・読書プログラムを更新できます。管理室の「最新版を確認」は、押したときだけマニュアルの対応表を取得します。手元のソース、作品、認証設定を送信したり、自動で書き換えたりしません。

既存の文庫は [Mac・Windowsの更新手順](https://mitsukoo.github.io/zenbun-manual/recovery.html#upgrade) を先に確認してください。管理室を終了してバックアップを取り、ソースの更新後に `npm ci` → `npm run admin:refresh` → `npm run admin` の順に実行します。管理室で静的版を再生成してください。WindowsのPowerShellでは `npm.cmd` を使います。

`admin:refresh` は画面の生成物を `data/previous-ui-…` に退避して作り直します。作品・履歴・設定は維持されます。作品を変更していない場合も「公開管理」から「プログラムのみ更新」で反映できます。既存環境で `admin:init` をやり直す必要はありません。

## 使うPCを選ぶ

- [Macの手順](https://mitsukoo.github.io/zenbun-manual/#start)ではターミナルを使います。
- [Windows 11の手順](https://mitsukoo.github.io/zenbun-manual/windows.html)ではPowerShell 7と `npm.cmd` を使います。
- 初回の検索ができたら、[AWS・Cloudflareの公開設定例](https://mitsukoo.github.io/zenbun-manual/settings.html)と[確認済みの範囲](https://mitsukoo.github.io/zenbun-manual/verification.html)を読んでください。

## 初めて動かす

MacではNode.js 22.23.5、GitHub ActionsのWindowsとUbuntuではNode.js 24で動作確認しました。Node.js 22.19以降の22系、または24 LTSを使ってください。新しい作業フォルダーを使います。ローカルの試用にクラウド契約は不要です。

```sh
git clone --branch v1.1.0 --depth 1 https://github.com/mitsukoo/zenbun-starter.git my-library
cd my-library
npm ci
npm run admin:init
npm run admin
```

[文庫管理室](http://127.0.0.1:4317/) を開き、「静的プレビュー」→「静的版を生成」→「静的版を開く」と進みます。「河童」で「雨上がりの図書室」が1件見つかれば成功です。終了は Control + C。次回は `npm run admin` だけで起動します。ポート番号を変える例は `ADMIN_PORT=4320 npm run admin` です。

- 自分の原稿で始める場合は最初の `npm run admin:init` を `npm run admin:init -- ./books.json` に置き換えます。UTF-8の配列を使います。例は [原稿の準備](https://mitsukoo.github.io/zenbun-manual/#manuscripts) をご覧ください。
- サイト名の初期値は [src/edition.ts](src/edition.ts) の `titleBase` です。初期化前に変更してください。公開画面の料金は実証サイト規模の参考例です。[src/price.ts](src/price.ts) の前提を確認してください。
- 作品・履歴・配信用ファイルは `data/` 配下に置かれます。既存の原稿に対して再初期化しないでください。自分の原稿はGit管理の外に置き、別途バックアップします。
- 実証用の5,000万文字、個別の本番設定、認証情報は含みません。フォークやブランチを使うと独自の変更を管理できます。タグの取得直後は `git switch -c my-library` で作業ブランチを作れます。

## 初回公開と更新

[公開ガイド](https://mitsukoo.github.io/zenbun-manual/#publish) を読み、公開用の原稿を再確認します。公開設定の例は [deploy/publish.example.json](deploy/publish.example.json) です。ファイル内のすべての値はサンプルです。

```sh
npm run admin:export -- deploy/publish.example.json
```

これは静的プレビュー生成後に初回配信用ファイルをローカルへ書き出す試験です。AWSは小さな文庫でも約10万の索引ファイルを生成します。空き容量を十分に確保してください。試験出力は本番に使わず、同じ版での再出力時は試験分を別の場所へ移します。実際の転送・DNS設定は別の作業です。データフォルダー全体やプレビューZIP、管理室を一般に公開しないでください。

クラウドへのログイン不要で試せるのは、AWS初回配信用ファイルの照合と、CloudflareのローカルR2・Pages・制限Workerの起動です。[Macで試す](https://mitsukoo.github.io/zenbun-manual/hosting.html#practice) ・ [Windowsで試す](https://mitsukoo.github.io/zenbun-manual/windows.html#local)

AWSの初回はTerraformの初期関数に対応する節単位の配信です。初回版を設置し、管理室から最初に再公開すると、複数節をまとめた読書用ページが有効になります。Cloudflareでは初回からPages Functionsが必要な節をまとめます。新設環境での公開には各自の設定・料金の確認が必要です。

## 2回目からの公開

静的版を再生成して確認し、管理室の「公開管理」で方法と公開先を選びます。[3つの公開方法と復元のガイド](https://mitsukoo.github.io/zenbun-manual/publish.html)

| 公開方法 | 使うとき |
| --- | --- |
| 作品の更新 | 作品を追加・編集・削除したとき。変更した作品を確認して公開します。 |
| プログラムのみ更新 | 公開済みの作品と索引を使って検索画面や読書画面を更新するとき。公開先ごとに互換性を確認します。 |
| 全体の再構築 | 索引の仕組みが変わったときや、変更の有無にかかわらず生成済みの静的版全体を配信し直すとき。 |

「公開内容を確認」で公開先、版、作品の変更を確認し、「公開する」を押します。両社へ同時に公開した場合も結果は個別に記録されます。切り替え後は自動検査が走ります。必要なときは対象サイトの「前回の公開版に戻す」で、プログラムだけを更新する直前の版にも戻せます。手元の原稿と編集履歴は維持されます。直前の版に必要なS3やR2のファイル、Pagesのデプロイ、手元の公開記録を保管してください。

通信が不安定なときは、失敗した検索データだけを再試行します。[エラー表示の見方と再試行](https://mitsukoo.github.io/zenbun-manual/recovery.html#reader)

## 開発者向けの確認

```sh
npm run typecheck
npm run admin:check
npm test
```

通常のテストでは専用データを使う項目をスキップします。[初回構築試験](.github/workflows/first-install.yml)は空の環境でサンプルの生成、両版の書き出し、模擬配信によるブラウザ検索、Wranglerの起動、AWSの初回ファイルの事前検査を実行します。クラウドの認証情報は使用しません。公開版を作るには管理室の静的プレビュー機能を使用します。管理室をインターネットに公開しないでください。

新規サンプル1作品を上記の設定例で書き出した直後に、次のコマンドで通信断、古い本文、破損した索引、HTTP 403・429・503、抜粋の再取得を確認できます。最後のコマンドは管理室を開き、試験用コピーで3方式の公開と前回版への復元を検査します。公開設定を作る前の状態で実行します。実際の配信先には接続しません。

```sh
npx playwright install chromium webkit
node --import tsx scripts/check-delivery.mjs
node --import tsx scripts/check-delivery.mjs --webkit
node --import tsx scripts/check-publish.mjs
```

## 利用条件

KBDB ORGの自作コードと配布用に描いた public/ の背景・挿絵5枚には[MITライセンス](LICENSE)を適用します。第三者のソフトウェアや画像等の素材、収蔵作品・原稿はこの許諾の対象外です。各権利者の条件に従ってください。公開時は利用可能な画像と原稿をご用意ください。[マニュアル本文](https://mitsukoo.github.io/zenbun-manual/)は [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja) です。
