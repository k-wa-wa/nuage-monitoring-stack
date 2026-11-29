# monitoring-pwa backend

`monitoring-pwa` のバックエンド API サーバーである。SQLite のスキーマ管理には `github.com/golang-migrate/migrate/v4`（`modernc.org/sqlite` ドライバ + `source/iofs`）を用いる。

## DB マイグレーションの仕組み

### SQL ファイルの置き場と埋め込み

- SQL ファイルは [migrations/](internal/infra/sqlite/migrations/) に `NNN_name.up.sql` / `NNN_name.down.sql` として置く。
- [migrate.go](internal/infra/sqlite/migrate.go) の `//go:embed migrations/*.sql` でバイナリへ埋め込むため、コンテナ内に SQL ファイルを別途配置する必要はない。
- 適用済みの版は `migrate_versions` テーブルに記録する（旧方式の `schema_migrations` テーブルと列の形が異なるため別名にしている）。
- 新しいマイグレーションを追加したら、[migrate.go](internal/infra/sqlite/migrate.go) の `schemaVersion` 定数も最新の版番号へ更新する（`TestEmbeddedSchemaVersionMatchesFiles` で一致を検証している）。

### スキーマ変更のルール（2 段階変更）

列を消す・名前を変えるなど後方互換性の無い変更を行うときは、必ず **2 段階に分けて** 進める。

1. 最初の版で、新しい列やテーブルを追加する（古い列・テーブルはまだ残し、新旧どちらのコードも動く状態にする）。
2. 古いコードが完全に切り替わって使われなくなった次の版で、不要になった古い列・テーブルを削除する。

ローリングアップデートの切り替え中や異常時の切り戻しで、古いコードが新しいスキーマの上で動く場合があるためである。

### 本番での流れ方（initContainer と起動時検証）

1. Pod 起動時、まず `monitoring-pwa-backend` Deployment の `initContainer`（`migrate`）がアプリ本体と同じイメージで `/app/server migrate up` を実行する。
   - 渡す環境変数は `DB_PATH` のみとし、VAPID や署名鍵などの secret は渡さない。
   - 新しい版が無いとき（`migrate.ErrNoChange`）は正常終了（終了コード 0）する。
   - エラー発生時や `dirty` 状態のときは 0 以外で終了し、本体のコンテナを起動させない。
2. アプリ本体（`backend`）は起動時の `InitDB` で、DB の版がバイナリの `schemaVersion` と一致し `dirty` でないことだけを検証する。
   - `migrate up` が流れていない（未初期化・版が古い）、`dirty` である、または DB の版がバイナリより新しい場合は起動せずエラー終了する。

### 既存の v3 からの移行

- `001_initial_schema.up.sql` は `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` / `INSERT OR IGNORE` で定義しており、既存の v3 スキーマ（`subscriptions.user_id` を含む）のデータを残したまま適用できる。
- `002_drop_legacy_schema_migrations.up.sql` で旧 `schema_migrations` テーブルを削除する。
- 旧 `schema_migrations` の版が 3 でない場合や、`notifications` テーブルが残る v2 以前の DB を検出した場合は、データを誤って壊さないよう自動移行を行わずエラーで停止する。

### ローカルでの実行方法

#### マイグレーションを手動で流してから起動する（本番と同じ方式）

```bash
cd monitoring-pwa/backend
DB_PATH=./monitoring-pwa.db go run ./cmd/server migrate up
DB_PATH=./monitoring-pwa.db go run ./cmd/server migrate version
# 必要な環境変数を設定した上でサーバーを起動する
go run ./cmd/server
```

`migrate down` で全マイグレーションの取り消しもできる。

#### 起動時に自動適用する（ローカル開発・検証用）

`DB_AUTO_MIGRATE=true` を設定すると、サーバー起動時に `MigrateUp` を実行してから `InitDB` の検証へ進む。既定値は `false` であり、本番マニフェストでは使用しない。

```bash
DB_AUTO_MIGRATE=true DB_PATH=./monitoring-pwa.db go run ./cmd/server
```

## テスト

```bash
cd monitoring-pwa/backend
go vet ./...
go test ./...
```
