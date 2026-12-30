# 文庫スターター

自分の原稿から、日本語の部分一致検索と読書画面を備えた静的サイトを作れます。編集用のSQLiteと管理画面は自分のPCで使い、読者には静的な本文と索引を配信します。

**v1.0.1**　[構築・運用マニュアル](https://mitsukoo.github.io/zenbun-manual/)　[小さな実習サイト](https://mitsukoo.github.io/zenbun-manual/example/site/)　[実証サイト・AWS](https://zenbun.kbdb.dev/)　[実証サイト・Cloudflare](https://zenbun2.kbdb.dev/)

## 初めて動かす

macOS、Node.js 22.23.5、npm 10.9.9で検証しました。Node.js 22.16以降の22系、または24 LTSを使ってください。新しい作業フォルダーを使います。ローカルの試用にクラウド契約は不要です。

```sh
git clone --branch v1.0.1 --depth 1 https://github.com/mitsukoo/zenbun-starter.git my-library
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

AWSの初回はTerraformの初期関数に対応する節単位の配信です。初回版を設置し、管理室で作品を変更して最初に再公開すると、複数節をまとめた読書用ページが有効になります。Cloudflareでは初回からPages Functionsが必要な節をまとめます。新設環境での公開には各自の設定・料金の確認が必要です。

## 開発者向けの確認

```sh
npm run typecheck
npm run admin:check
npm test
```

一部の実証用大規模テストは専用データを必要とするので、通常はスキップします。公開版を作るには管理室の静的プレビュー機能を使用します。管理室をインターネットに公開しないでください。

## 利用条件

KBDB ORGの自作コードと配布用に描いた public/ の背景・挿絵5枚には[MITライセンス](LICENSE)を適用します。第三者のソフトウェアや画像等の素材、収蔵作品・原稿はこの許諾の対象外です。各権利者の条件に従ってください。公開時は利用可能な画像と原稿をご用意ください。[マニュアル本文](https://mitsukoo.github.io/zenbun-manual/)は [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja) です。
