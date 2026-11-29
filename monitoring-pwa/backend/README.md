# monitoring-pwa backend

`monitoring-pwa` のバックエンド API サーバーである。データベースはクラスター内の Postgres（`postgres:16`、ドライバは `github.com/jackc/pgx/v5/stdlib`）を使用し、スキーマ管理には `github.com/golang-migrate/migrate/v4`（`source/iofs` + `database/pgx/v5`）を用いる。

## DB マイグレーションの仕組み

### SQL ファイルの置き場と埋め込み

- SQL ファイルは [migrations/](internal/infra/dbmigrate/migrations/) に `NNN_name.up.sql` / `NNN_name.down.sql` として置く。
- [migrate.go](internal/infra/dbmigrate/migrate.go) の `//go:embed migrations/*.sql` でバイナリへ埋め込むため、コンテナ内に SQL ファイルを別途配置する必要はない。
- 適用済みの版は `migrate_versions` テーブルに記録する。
- 新しいマイグレーションを追加したら、[migrate.go](internal/infra/dbmigrate/migrate.go) の `SchemaVersion` 定数も最新の版番号へ更新する（`TestEmbeddedSchemaVersionMatchesFiles` で一致を検証している）。

### スキーマ変更のルール（2 段階変更）

列を消す・名前を変えるなど後方互換性の無い変更を行うときは、必ず **2 段階に分けて** 進める。

1. 最初の版で、新しい列やテーブルを追加する（古い列・テーブルはまだ残し、新旧どちらのコードも動く状態にする）。
2. 古いコードが完全に切り替わって使われなくなった次の版で、不要になった古い列・テーブルを削除する。

ローリングアップデートの切り替え中や異常時の切り戻しで、古いコードが新しいスキーマの上で動く場合があるためである。

### 本番での流れ方（initContainer と起動時検証）

1. Pod 起動時、まず `monitoring-pwa-backend` Deployment の `initContainer`（`migrate`）がアプリ本体と同じイメージで `/app/server migrate up` を実行する。
   - 渡す環境変数は Postgres 接続用（`POSTGRES_HOST` / `POSTGRES_PORT` / `SSL_MODE` / `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_DSN`）のみとし、VAPID や署名鍵などの secret は渡さない。
   - `migrate up` は Postgres が起動して接続を受け付けるまで最大 60 秒待機してからマイグレーションを実行する。時間内に接続できない場合は 0 以外で終了する。
   - 新しい版が無いとき（`migrate.ErrNoChange`）は正常終了（終了コード 0）する。
   - エラー発生時や `dirty` 状態のときは 0 以外で終了し、本体のコンテナを起動させない。
2. アプリ本体（`backend`）は起動時の `InitDB` で、DB の版がバイナリの `SchemaVersion` と一致し `dirty` でないことだけを検証する。
   - `POSTGRES_DSN` が未設定または不正な場合は既定値へフォールバックせずエラー終了する。
   - `migrate up` が流れていない（未初期化・版が古い）、`dirty` である、または DB の版がバイナリより新しい場合は起動せずエラー終了する。

### 環境変数（DB 関連）

- `POSTGRES_DSN`: Postgres 接続文字列（必須）。K8s マニフェストでは pechka と同じく `postgres://$(POSTGRES_USER):$(POSTGRES_PASSWORD)@$(POSTGRES_HOST):$(POSTGRES_PORT)/$(POSTGRES_DB)?sslmode=$(SSL_MODE)&connect_timeout=3` で組み立てる。
- `DB_AUTO_MIGRATE`: ローカル開発・検証向けに、サーバー起動時に `dbmigrate.Up` を自動実行するか（`true` / `false`、既定値 `false`）。本番マニフェストでは使用しない。

### 本番の Postgres パスワードを更新する

Postgres 公式イメージが `POSTGRES_PASSWORD` をロールに設定するのは、空のデータディレクトリを初期化するときだけである。SOPS への移行などでパスワードを更新し、既存の PVC とデータを引き継ぐ場合は、次の順で切り替える。

1. 現在の `POSTGRES_USER` で対象 DB に `psql` で接続し、`\password` のプロンプトで新しいパスワードを設定する。DSN に埋め込めるよう、英数字で生成した値を使う。
2. Secret `postgres-secret` の `POSTGRES_PASSWORD` に同じ値を反映し、backend の Pod を再作成して環境変数を読み直す。
3. initContainer の `migrate` が正常終了し、backend の Pod が Ready になったことを確認する。

### ローカルでの実行方法

#### Postgres の起動例（Docker）

```bash
docker run --rm -d \
  --name monitoring-pwa-postgres \
  -e POSTGRES_USER=monitoring_pwa \
  -e POSTGRES_PASSWORD=changeme \
  -e POSTGRES_DB=monitoring_pwa \
  -p 5432:5432 \
  postgres:16
```

#### マイグレーションを手動で流してから起動する（本番と同じ方式）

```bash
cd monitoring-pwa/backend
export POSTGRES_DSN="postgres://monitoring_pwa:changeme@localhost:5432/monitoring_pwa?sslmode=disable&connect_timeout=3"
go run ./cmd/server migrate up
go run ./cmd/server migrate version
# 必要な環境変数を設定した上でサーバーを起動する
go run ./cmd/server
```

全マイグレーションを取り消す場合は `migrate down --all` を使う。

> **警告**: `server migrate down --all` は `subscriptions` を含むすべてのテーブルとデータを削除する。ローカル検証専用であり、本番環境では実行しないこと。

#### 起動時に自動適用する（ローカル開発・検証用）

`DB_AUTO_MIGRATE=true` を設定すると、サーバー起動時に `dbmigrate.Up` を実行してから `InitDB` の検証へ進む。既定値は `false` であり、本番マニフェストでは使用しない。

```bash
DB_AUTO_MIGRATE=true \
POSTGRES_DSN="postgres://monitoring_pwa:changeme@localhost:5432/monitoring_pwa?sslmode=disable&connect_timeout=3" \
go run ./cmd/server
```

## テスト

Go のバックエンドテストと `echo-bot` の E2E テストは、`TEST_POSTGRES_DSN` で接続した Postgres 上でテストごとに一時データベースを作成して実行する（`TEST_POSTGRES_DSN` が未設定の場合は skip せずエラー終了する）。

```bash
cd monitoring-pwa/backend
export TEST_POSTGRES_DSN="postgres://monitoring_pwa:changeme@localhost:5432/monitoring_pwa?sslmode=disable"
go vet ./...
go test -race ./...
```
