# PWave

日本語 | [English](README.en.md)

**揺れを、いち早く。** 日本の地震と津波を知らせる Discord bot です。1 つの地震につき 1 通のメッセージを送り、続報が届くたびに更新します。

> [!WARNING]
> 非公式の bot です。情報の遅れ、誤り、欠落がありえます。身の安全に関わる判断には、必ず気象庁などの公式情報を確認してください。

## 特徴

- 気象庁の発表前に、揺れの検知を「未確認」として通知
- 緊急地震速報（警報）と、その取り消しを通知
- 震度速報から詳細な震源・震度まで、同じメッセージを更新
- 警報と取り消しは返信でも通知（メッセージの編集では通知が鳴らないため）
- 大津波警報、津波警報、津波注意報の発表、切り替え、解除を通知
- 強い地震や津波警報のときに、選んだロールをメンション
- 日本語と英語の表示に対応
- 選んだ都道府県が揺れたときだけ通知する絞り込み。選んだ地域の震度や警報を先頭に表示
- 切断中に届いた情報を再接続時に補完し、P2P地震情報が止まっても気象庁のデータで地震情報を継続
- 揺れの報告が多い地域、緊急地震速報の対象地域、震度と震源、海外の地震や噴火の場所、津波の警報・注意報が出ている海岸を示す地図を自動で作成し、続報のたびに更新（作れないときは Yahoo!天気・災害の画像を表示）
- 通知を送れなくなったら、サーバーの所有者に DM で一度だけ知らせる

## 通知の流れ

| 段階 | きっかけ | 表示 |
|---|---|---|
| 揺れ検知 | P2P地震情報の利用者による報告の解析結果 | 未確認。6 分以内に発表がなければ「発表なし」に変更 |
| 警報 | 緊急地震速報（警報） | 強い揺れなどが予想される地域。予想震度と規模は表示しない |
| 地震情報 | 気象庁の発表 | 震度、震源、規模、津波の有無 |

揺れが小さい地震は検知できないことが多く、その場合は気象庁の発表が初報になります。

揺れ検知は震度が分かる前に届くため、「通知する震度」の設定に関係なく通知します。不要な場合は `/quake settings` でオフにできます。

### 地域の絞り込み

`/quake settings` で都道府県を選ぶと、その地域に関係する情報だけを通知します。選ばなければ全国が対象です。

- 地震情報は、選んだ地域の震度が「通知する震度」以上のときに通知します。海外の地震は通知しません。
- 緊急地震速報、津波、揺れ検知は、対象の地域に含まれるときに通知します。
- 一度通知したメッセージは、続報で対象から外れても更新を続けます。

### 海外の地震

気象庁は、海外の大きな地震と大規模な噴火も発表します。「通知する震度」が「すべての地震」で、地域を絞っていないときに通知します。`/quake settings` の「そのほかの設定」でオフにできます。

### メンション

`/quake settings` の「そのほかの設定」でロールと震度を選ぶと、その震度に達したときに一度だけメンションします。緊急地震速報（警報）は震度5弱以上として扱います。津波は、津波警報と大津波警報のときにメンションします。

ロールの設定で「このロールに対して @mention を許可する」をオンにしてください。オフの場合は、設定パネルに警告が出ます。

### 津波

津波の警報・注意報は、地震とは別のメッセージで通知します。発表から解除まで同じメッセージを更新し、警報への引き上げと解除は返信でも通知します。「通知する震度」の設定には影響されません。

津波の情報は P2P地震情報だけから受け取ります。P2P地震情報が止まっている間は届きません。

## セットアップ

Node.js 24 以上と、[Discord Developer Portal](https://discord.com/developers/applications) で作成した bot が必要です。

```bash
npm install
cp .env.example .env        # DISCORD_TOKEN と DISCORD_CLIENT_ID を設定
npm run register:commands   # Slash コマンドを登録
npm run dev
```

bot をサーバーに招待するときは、スコープに `bot` と `applications.commands` を選び、「チャンネルを見る」「メッセージを送信」「埋め込みリンク」「メッセージ履歴を読む」「ファイルを添付」の権限を付けてください（「ファイルを添付」がないと、自作の地図は表示されません）。招待後、通知したいチャンネルで `/quake setup` を実行します。

## コマンド

| コマンド | 内容 | 必要な権限 |
|---|---|---|
| `/quake setup` | 実行したチャンネルを通知先にする | サーバー管理 |
| `/quake settings` | 通知先、通知する震度、対象の地域、揺れ検知と津波のオン・オフ、メンション、言語を設定する | サーバー管理 |
| `/quake disable` | 通知を無効にする | サーバー管理 |
| `/quake test` | テスト通知を送る | サーバー管理 |
| `/quake status` | 現在の設定を表示する | なし |
| `/quake latest` | 最新の地震を地図付きで表示する。ほかの最近の地震も選べる | なし |
| `/quake help` | 使い方と、届く情報の種類を表示する | なし |

## 設定

必須なのは `DISCORD_TOKEN` と `DISCORD_CLIENT_ID` だけです。ほかの項目と既定値は [.env.example](.env.example) にあります。

| 変数 | 内容 |
|---|---|
| `DATABASE_URL` | SQLite ファイルの保存先 |
| `LOG_LEVEL` | ログの詳しさ |
| `HEALTH_PORT` | 監視用の HTTP サーバーのポート（空なら起動しない） |
| `P2PQUAKE_LOG_INCOMING` | `true` にすると、受信した情報をすべてログに出す |
| `YAHOO_IMAGE_RETRY_DELAYS_MS` | 画像の取得を試みるタイミング（地震情報の受信からの経過ミリ秒） |
| `JMA_POLL_INTERVAL_MS` | 気象庁のデータを確認する間隔（ミリ秒） |

## Docker で動かす

```bash
docker build -t pwave .
docker run --rm --env-file .env -e DATABASE_URL=/data/pwave.sqlite -e HEALTH_PORT=8080 pwave node dist/scripts/register-commands.js
docker run -d --name pwave --restart unless-stopped --env-file .env \
  -e DATABASE_URL=/data/pwave.sqlite -e HEALTH_PORT=8080 -v pwave-data:/data pwave
```

同じトークンで 2 つ同時に動かすと、通知が二重に届きます。更新するときは、古いほうを止めてから起動してください。

- `/live` はプロセスが動いていれば 200 を返します（コンテナのヘルスチェック用）。
- `/ready` は Discord と P2P地震情報の両方につながっていれば 200、どちらかが切れていれば 503 を返します（監視用）。

## バックアップ

データベースと同じ場所の `backups/` に、1 日 1 回控えを作り、7 日分を残します。戻すときは bot を止め、データベースの `-wal` と `-shm` のファイルを消してから、控えをデータベースのファイル名でコピーします。

## 開発

```bash
npm run lint    # 型チェック
npm test        # テスト
npm run build   # dist/ に出力
npm start       # ビルド済みの bot を起動
npm run timings # 発表から投稿までにかかった時間の集計（直近30日）
```

| ディレクトリ | 役割 |
|---|---|
| `src/sources` | P2P地震情報、気象庁、Yahoo からの取得 |
| `src/domain` | 地震の照合や段階の判定、津波情報の解釈 |
| `src/services` | 受信、統合、通知の処理 |
| `src/storage` | SQLite への保存 |
| `src/ui` | Discord での表示（文言は `src/ui/texts`） |
| `src/commands`, `src/interactions` | Slash コマンド |

## 情報の出典

- [気象庁](https://www.jma.go.jp/bosai/map.html#contents=earthquake_map)（地震情報を加工して表示）
- [P2P地震情報](https://www.p2pquake.net/)（地震情報、津波予報、緊急地震速報は、気象庁の発表に基づくもの）
- [気象庁の多言語辞書](https://www.data.jma.go.jp/developer/multilingual.html)（英語の地名と呼びかけ文。一部を加工）
- [Yahoo!天気・災害](https://typhoon.yahoo.co.jp/weather/jp/earthquake/list/)（予備の震度分布画像）
- [気象庁 予報区等GISデータ](https://www.data.jma.go.jp/developer/gis.html)・[震度観測点一覧](https://www.data.jma.go.jp/eqev/data/intens-st/)（加工して `assets/` に収録。`scripts/build-map-assets.py` で作り直せます）
- [Natural Earth](https://www.naturalearthdata.com/)（世界地図。パブリックドメイン。`scripts/build-world-map.py` で作り直せます）
- [Noto Sans JP](https://github.com/notofonts/noto-cjk)（地図の文字。SIL Open Font License 1.1）

## ライセンス

コードは [MIT](LICENSE) です。`assets/` の地図と観測点のデータは気象庁のものを加工しており、フォントは [SIL Open Font License 1.1](assets/fonts/OFL.txt) に従います。
