/** 対応する表示言語の一覧。言語を追加する際はここに定義を足し、翻訳カタログを追加する。 */
export const SUPPORTED_LOCALES = [
	{ code: 'ja', nativeLabel: '日本語' },
	{ code: 'en', nativeLabel: 'English' }
] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]['code']

export const DEFAULT_LOCALE: Locale = 'ja'

/** 表示エラーをコードと付加情報で保持し、UI 描画時に選択言語で解決するための識別子。 */
export type AppErrorCode =
	| 'auth.rate_limited'
	| 'auth.invalid_passphrase'
	| 'auth.http_error'
	| 'auth.network_error'
	| 'chat.session_expired'
	| 'chat.channel_load_failed'
	| 'chat.thread_load_failed'
	| 'chat.send_http_error'
	| 'chat.send_network_error'
	| 'alerts.load_failed'
	| 'notifications.load_failed'
	| 'search.failed'
	| 'push.unsupported'
	| 'push.permission_denied'
	| 'push.vapid_failed'
	| 'push.subscribe_failed'
	| 'push.test_failed'
	| 'push.sync_http_error'
	| 'push.sync_network_error'
	| 'push.check_failed'
	| 'push.unknown_error'

export interface AppError {
	code: AppErrorCode
	status?: number
	detail?: string
}
