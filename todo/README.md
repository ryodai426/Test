# わすれないYO

「忘れる前に気づかせる」共同タスク管理アプリ。スマホと会社のPCの両方から、同じ予定・メモを入れられます。

- **引き継ぎ用の要件定義書（最新・これを正とする）：[docs/要件定義書_引き継ぎ.md](docs/要件定義書_引き継ぎ.md)**
- 初期の検討メモ（古い）：[docs/要件定義書_ブラッシュアップ.md](docs/要件定義書_ブラッシュアップ.md)
- 構成：Next.js 15（App Router）＋ Postgres（Neon）＋ Web Push、Vercel にデプロイ

## デプロイ手順（Vercel + Neon）

このリポジトリのルートには別のアプリ（発明日記）があるので、**Vercel では別プロジェクトとして作り、Root Directory を `todo` にします。**

1. **Vercel** で「Add New → Project」→ このリポジトリを選び、**Root Directory = `todo`**
2. プロジェクトの「Storage」タブから **Neon** を追加（`DATABASE_URL` が自動で入る）
   - 表（テーブル）は、アプリが初めてデータベースを使うときに自動で作られます。SQL を流す作業は不要です
3. プッシュ通知の鍵を用意する（`npm run vapid` で出る2つの値。パソコンがなければ、Web の VAPID 鍵生成ツールでも可）
4. Environment Variables に以下を設定（`.env.example` 参照）
   - `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`（`mailto:自分のメール`）
   - `CRON_SECRET`（長いランダム文字列）
5. 環境変数を入れたら Redeploy

### 時間どおりの通知を動かす（毎分の呼び出し）

会議の30分前・未記入メモなどの通知は、サーバーが **`/api/cron` を呼ばれたとき** にまとめて送ります。
**毎分** 呼びます（通知は最大1分ほど遅れて届きます）。「5分前」の通知を時間どおりに届けるため、10分おきから変えました。
Vercel の Hobby プランの Cron は1日1回までなので、無料の外部サービスを使います。

1. **Upstash Redis を追加する（Neon の無料枠を守るため。おすすめ）**
   - Vercel のプロジェクト → Storage → Create Storage → **Upstash** の中の **Upstash for Redis**（赤い丸のアイコン）→ 無料プランで作って、このプロジェクトにつなぐ → Redeploy
   - 一覧のすぐ上にある「Redis」（Redis 社のサービス）は別物で、使えません
   - つなぐときに「REDIS_URL がもうある」と出たら、Connection Name に `UPSTASH` と入れる（変数の名前の頭に UPSTASH が付き、そのまま読み取れる）
   - 「次に通知を送る時刻」をここに置き、呼び出しのたびにデータベースを起こさずに済みます（時刻が来たときだけデータベースを見る）
   - なくても動きますが、その場合は呼び出しのたびにデータベースが起き、Neon の無料枠（月100 CU時間）を使い切る恐れがあります
2. [cron-job.org](https://cron-job.org) などで、次の設定のジョブを作る
   - URL：`https://<あなたのドメイン>/api/cron`
   - 間隔：毎分（Every minute）
   - ヘッダー：`Authorization: Bearer <CRON_SECRET>`
3. `/api/health` の「通知の時刻の保存場所（Upstash Redis）」が OK になっていることを確かめる

`/api/cron` の返事の `checked` は、その回にデータベースを見たか（false ならデータベースを起こしていない）、`nextAt` は次に送る時刻です。`?force=1` を付けると、時刻に関係なく今すぐ確かめます。

> アプリを開いている間は、ブラウザ側でも同じタイミングで画面に大きく表示します。外部の呼び出しがなくても、開いている間は気づけます。

### iPhone で通知を受け取るには
Safari で開き、共有ボタン →「ホーム画面に追加」→ ホーム画面のアイコンから開いて、⚙ 設定 →「この端末で通知を受け取る」。（iOS 16.4 以降）

## WORK UP と連携（使う人だけ）

WORK UP（タスクの段取りアプリ、`ryodai426/WORK-UP`）とつなぐと、予定に WORK UP のプロセスを紐づけられます。つないでいない人の画面は変わりません。

1. WORK UP の「設定 → わすれないYO と連携」で6桁のコードを出す
2. わすれないYO の「設定 → WORK UP と連携」に、WORK UP の URL と6桁を入れて「つなぐ」

- 予定の画面に「WORK UP のおすすめ」（優先度の高いプロセスを、平日 9:00〜18:00 の空き時間に当てはめて3つ）と「WORK UP のプロセス」が出る
- 紐づけた予定を完了すると WORK UP のプロセスも完了。WORK UP で完了したものは、わすれないYO を開いたときに予定も完了になる
- 環境変数の追加は要らない（つないだときの合言葉はデータベースに入る）

## ローカル開発

```bash
cd todo
npm install
cp .env.example .env.local   # DATABASE_URL などを書く
npm run db:migrate
npm run dev
```

## ファイル構成

[docs/要件定義書_引き継ぎ.md](docs/要件定義書_引き継ぎ.md) の「4. ファイル構成」を見てください。
