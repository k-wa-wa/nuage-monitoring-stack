INSERT INTO channels (id, name, is_channel, is_im, dm_user_id, topic, purpose, created_at)
VALUES ('C04GENERIC', 'generic', TRUE, FALSE, '', '汎用 Webhook 通知', '汎用 Webhook から送信された通知', CURRENT_TIMESTAMP)
ON CONFLICT (id) DO NOTHING;
