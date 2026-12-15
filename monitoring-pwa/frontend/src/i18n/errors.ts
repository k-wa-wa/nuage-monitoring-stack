import type { AppError, AppErrorCode } from '../types/i18n'
import type { MessageId, TFunction } from './t'

const ERROR_MESSAGE_IDS = {
	'auth.rate_limited': 'error.auth.rateLimited',
	'auth.invalid_passphrase': 'error.auth.invalidPassphrase',
	'auth.http_error': 'error.auth.http',
	'auth.network_error': 'error.auth.network',
	'chat.session_expired': 'error.chat.sessionExpired',
	'chat.channel_load_failed': 'error.chat.channelLoadFailed',
	'chat.thread_load_failed': 'error.chat.threadLoadFailed',
	'chat.send_http_error': 'error.chat.sendHttp',
	'chat.send_network_error': 'error.chat.sendNetwork',
	'chat.channel_notification_save_failed': 'error.chat.channelNotificationSaveFailed',
	'alerts.load_failed': 'error.alerts.loadFailed',
	'notifications.load_failed': 'error.notifications.loadFailed',
	'search.failed': 'error.search.failed',
	'push.unsupported': 'error.push.unsupported',
	'push.permission_denied': 'error.push.permissionDenied',
	'push.vapid_failed': 'error.push.vapidFailed',
	'push.subscribe_failed': 'error.push.subscribeFailed',
	'push.test_failed': 'error.push.testFailed',
	'push.sync_http_error': 'error.push.syncHttp',
	'push.sync_network_error': 'error.push.syncNetwork',
	'push.check_failed': 'error.push.checkFailed',
	'push.unknown_error': 'error.push.unknown'
} as const satisfies Record<AppErrorCode, MessageId>

export function formatAppError(t: TFunction, error: AppError | string | null | undefined): string | null {
	if (!error) return null
	if (typeof error === 'string') return error
	return t(ERROR_MESSAGE_IDS[error.code], {
		status: String(error.status ?? 0),
		detail: error.detail ?? ''
	})
}
