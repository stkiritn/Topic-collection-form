# トピック投稿フォーム

ログインした利用者がトピックを投稿し、一覧で確認できるWebアプリケーションです。

## 必要環境

- Node.js 22.13.0以降
- npm

## 起動

```sh
npm install
npm start
```

ローカル開発では、空のSQLiteファイル `frontend/db/app-libsql.sqlite` を使用します。`TOPIC_DATABASE_PATH` で開発用ファイルの場所を変更できます。

## 本番データベース

本番ではリモートlibSQLを使用します。`LIBSQL_URL` を必須で設定し、接続先で認証が必要な場合は `LIBSQL_AUTH_TOKEN` も設定してください。`PORT` はホスティング先が指定します。

```text
LIBSQL_URL=libsql://your-database.example
LIBSQL_AUTH_TOKEN=your-database-auth-token
```

本番環境で `LIBSQL_URL` が未設定の場合、サーバーは起動しません。本番では `TOPIC_DATABASE_PATH` を使ってローカルSQLiteへ接続することもできません。

Windows ARM64では `@libsql/client` のローカルSQLite用ネイティブバイナリが提供されていません。この環境ではリモートlibSQLを設定するか、x64版Node.jsを使用してください。リモート接続はHTTP用クライアントを使います。

## 旧DBについて

新しいデータベースは空の状態で初期化します。旧SQLiteファイルの投稿や削除記録は引き継がず、アプリから旧DBを読み書きしません。新DBから旧DBへの移行・切戻し機能も設けていません。旧DBを本番設定に指定して新DBの代わりに使うことはできません。

## ログイン試行制限

同じクライアントIPからパスワードを10回連続で誤ると、そのIPからのログインを20分間ロックします。ログインに成功すると失敗回数はリセットされます。試行回数とセッションはメモリ上で管理するため、複数プロセス・複数インスタンスで運用する場合は共有ストアが必要です。

## 投稿

投稿者名は50文字以内、本文は500文字以内です。投稿APIでは再送時の重複を防ぐため `requestId` と `databaseGeneration` が必須です。`databaseGeneration` は `/api/session-context` が返す値で、`requestId` はその値にハイフンと一意なIDを続けたものにしてください。画面からの投稿では自動で付与されます。データベース切替前の送信は、新しい世代では再送として受け付けません。
