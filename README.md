# まちBBS サイトプラグイン（Siki）

Siki で [まちBBS](https://machi.to/) の各地域の板とスレッド、過去ログ倉庫を閲覧し、スレッドにレスを書き込むためのサイトプラグインです。スレッドの作成はできません（まちBBSのスレッドは申請で作られます）。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが通信する先は machi.to だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「まちBBS」を導入します。

以前の Siki に内蔵されていたまちBBSの対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、そのまま開けます（板とスレッドのキー、レスの番号は内蔵と同じです）。

## 書き込むもの

書き込みは、利用者が Siki で書き込みの操作をしたときだけ行います。送る先と項目は次のとおりで、以前の内蔵の対応と同じです。

| 操作 | 送る先 | 送る項目 |
| --- | --- | --- |
| レス | `POST https://machi.to/bbs/write.cgi` | `submit=書き込む`、時刻（`TIME`）、`READ=TRUE`、`CC=あ`、名前（`NAME`）、メール（`MAIL`）、本文（`MESSAGE`）、板（`BBS`）、スレッド（`KEY`） |

- フォームは Shift_JIS で送ります。Shift_JIS にない文字は数値文字参照（`&#…;`）にします。本文の `〜` と `～` は、内蔵の対応と同じく `&#12316;` にして送ります。
- サイトがエラーの文（`<div align="left"><b>…</b>`）を返したときは、その文を Siki のエラーとして表示します。スレッドのページへ移ったときに、書き込めたものとします。それ以外の応答は「書き込めたか確かめられませんでした」として、応答の URL とページの題名をプラグインのログに残します。
- まちBBSは投稿者のホストを表示します。ホストが出るスレッドでは、書き込む前に Siki が「IPが表示されるスレッドです」と警告します（サイトごとの設定の「IP表示スレッドへの投稿警告」に従います。既定は「書き込み時にアラート表示」）。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://machi.to/<板>/` | 板のスレッドの一覧 |
| `https://machi.to/bbs/read.cgi/<板>/<スレッド>/` | スレッド |
| `https://machi.to/bbs/read.cgi/<板>/<スレッド>/<番号>` | スレッドの指定したレス |

`<地域>.machi.to`（`tokyo.machi.to` など）の URL と `json.cgi` の URL も同じように開きます。板は `tawara`（会議室）、`hokkaidou`、`touhoku`、`kousinetu`、`kanto`、`tokyo`、`tama`、`kana`、`toukai`、`kinki`、`osaka`、`cyugoku`、`sikoku`、`kyusyu`、`okinawa` です。

## 動作

- 一覧は `offlaw.cgi/2/<板>/` を読みます。板名と名無しの名前は、内蔵の対応と同じ表から出します（サイトは板の設定を配っていません）。スレッドの上限は 1000 です。
- スレッドは `offlaw.cgi/2/<板>/<スレッド>/` を読みます。更新では、保存済みのレスの次の番号から（`<番号>-`）だけを読みます。新しいレスがなければ何も変えません。
- 削除されたレスは番号を空けたまま「削除」として表示します。
- 各レスのホスト（サイトが表示するもの。運営のレスは `MODERATOR`）を Siki のホストの欄に出します。ホストで数えたり NG にしたりできます。
- 過去ログ倉庫は `/<板>/log.html` の年の一覧と、`/<板>/kako/<年>.html` のスレッドを出します。最初は最新の年を表示します。年のページはレス数を載せていないため、1000 と表示します（内蔵の対応と同じ）。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。サイトと同じ形の応答を試験の中で作り、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/machi-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。書き込みの宣言（`siki.post`）を変えたときは、登録一覧の `post` も合わせます。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。プラグインが SDK から使うのは型だけで、`dist/index.js` には `src/index.ts` のコードだけが入ります。過去ログ倉庫（`getArchive`）とホスト（`Post.host`）を扱える版の SDK が要ります。

## ライセンス

MIT
