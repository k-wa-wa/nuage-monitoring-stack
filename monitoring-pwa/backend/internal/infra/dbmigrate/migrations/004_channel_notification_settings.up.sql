CREATE TABLE IF NOT EXISTS channel_notification_settings (
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('normal', 'silent', 'off')),
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, channel_id)
);
