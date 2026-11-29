CREATE TABLE IF NOT EXISTS subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    user_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_channel BOOLEAN NOT NULL DEFAULT TRUE,
    is_im BOOLEAN NOT NULL DEFAULT FALSE,
    dm_user_id TEXT NOT NULL DEFAULT '',
    dm_bot_user_id TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id BIGSERIAL PRIMARY KEY,
    channel_id TEXT NOT NULL,
    ts TEXT NOT NULL,
    thread_ts TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL DEFAULT '',
    bot_id TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    blocks TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    source_kind TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    alert_status TEXT NOT NULL DEFAULT '',
    fired_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    UNIQUE(channel_id, ts)
);

CREATE INDEX IF NOT EXISTS idx_messages_channel_thread_ts ON messages(channel_id, thread_ts, ts);
CREATE INDEX IF NOT EXISTS idx_messages_activity ON messages(source_kind, thread_ts, ts);

CREATE TABLE IF NOT EXISTS channel_reads (
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    last_read_ts TEXT NOT NULL,
    PRIMARY KEY (user_id, channel_id)
);

CREATE TABLE IF NOT EXISTS alerts (
    fingerprint TEXT PRIMARY KEY,
    alertname TEXT NOT NULL,
    open_thread_ts TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL
);

INSERT INTO channels (id, name, is_channel, is_im, dm_user_id, topic, purpose, created_at)
VALUES
    ('C01ALERTMGR', 'alertmanager', TRUE, FALSE, '', 'Alertmanager アラート', 'Prometheus / Alertmanager の発報と解決スレッド', CURRENT_TIMESTAMP),
    ('C02ARGOCD', 'argocd', TRUE, FALSE, '', 'Argo CD 同期通知', 'Argo CD アプリケーション同期イベント', CURRENT_TIMESTAMP),
    ('C03KEEL', 'keel', TRUE, FALSE, '', 'Keel 更新通知', 'Keel コンテナイメージ自動更新イベント', CURRENT_TIMESTAMP),
    ('C04GENERIC', 'generic', TRUE, FALSE, '', '汎用 Webhook 通知', '汎用 Webhook から送信された通知', CURRENT_TIMESTAMP),
    ('C05GENERAL', 'general', TRUE, FALSE, '', '一般チャット', 'Bot との会話や運用メモ', CURRENT_TIMESTAMP)
ON CONFLICT (id) DO NOTHING;
