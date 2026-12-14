import { defineMessages } from 'react-intl'
import type { AppErrorCode, Locale } from '../types/i18n'
import type { ExternalLinkKind } from '../utils/url'

export const commonMessages = defineMessages<{
	reload: {}
	cancel: {}
	copy: {}
	online: {}
	offline: {}
	loading: {}
	alertFiring: {}
	alertResolved: {}
	today: {}
	yesterday: {}
	botFallback: {}
	botAuthorFallback: {}
	userAuthorFallback: {}
	repliesCount: { count: number }
}>({
	reload: {
		id: 'common.reload'
	},
	cancel: {
		id: 'common.cancel'
	},
	copy: {
		id: 'common.copy'
	},
	online: {
		id: 'common.online'
	},
	offline: {
		id: 'common.offline'
	},
	loading: {
		id: 'common.loading'
	},
	alertFiring: {
		id: 'common.alert.firing'
	},
	alertResolved: {
		id: 'common.alert.resolved'
	},
	today: {
		id: 'common.date.today'
	},
	yesterday: {
		id: 'common.date.yesterday'
	},
	botFallback: {
		id: 'common.botFallback'
	},
	botAuthorFallback: {
		id: 'common.botAuthorFallback'
	},
	userAuthorFallback: {
		id: 'common.userAuthorFallback'
	},
	repliesCount: {
		id: 'common.repliesCount'
	}
})

export const navMessages = defineMessages({
	home: {
		id: 'nav.home'
	},
	alerts: {
		id: 'nav.alerts'
	},
	notifications: {
		id: 'nav.notifications'
	},
	settings: {
		id: 'nav.settings'
	},
	emptyChannelHint: {
		id: 'nav.emptyChannelHint'
	}
})

export const uiMessages = defineMessages<{
	back: {}
	close: {}
	loading: {}
	search: {}
	clear: {}
	tabs: {}
	resizeAside: {}
	badgeCount: { count: number }
}>({
	back: {
		id: 'ui.back'
	},
	close: {
		id: 'ui.close'
	},
	loading: {
		id: 'ui.loading'
	},
	search: {
		id: 'ui.search'
	},
	clear: {
		id: 'ui.clear'
	},
	tabs: {
		id: 'ui.tabs'
	},
	resizeAside: {
		id: 'ui.resizeAside'
	},
	badgeCount: {
		id: 'ui.badgeCount'
	}
})

export const localeNameMessages = defineMessages<Record<Locale, {}>>({
	ja: {
		id: 'locale.name.ja'
	},
	en: {
		id: 'locale.name.en'
	}
})

export const externalLinkMessages = defineMessages<Record<ExternalLinkKind, {}>>({
	logs: {
		id: 'details.link.logs'
	},
	grafana: {
		id: 'details.link.grafana'
	},
	prometheus: {
		id: 'details.link.prometheus'
	},
	dashboard: {
		id: 'details.link.dashboard'
	},
	runbook: {
		id: 'details.link.runbook'
	},
	target_app: {
		id: 'details.link.targetApp'
	}
})

export const errorMessages = defineMessages<Record<AppErrorCode, { status?: number; detail?: string }>>({
	'auth.rate_limited': {
		id: 'error.auth.rateLimited'
	},
	'auth.invalid_passphrase': {
		id: 'error.auth.invalidPassphrase'
	},
	'auth.http_error': {
		id: 'error.auth.http'
	},
	'auth.network_error': {
		id: 'error.auth.network'
	},
	'chat.session_expired': {
		id: 'error.chat.sessionExpired'
	},
	'chat.channel_load_failed': {
		id: 'error.chat.channelLoadFailed'
	},
	'chat.thread_load_failed': {
		id: 'error.chat.threadLoadFailed'
	},
	'chat.send_http_error': {
		id: 'error.chat.sendHttp'
	},
	'chat.send_network_error': {
		id: 'error.chat.sendNetwork'
	},
	'chat.channel_notification_save_failed': {
		id: 'error.chat.channelNotificationSaveFailed'
	},
	'alerts.load_failed': {
		id: 'error.alerts.loadFailed'
	},
	'notifications.load_failed': {
		id: 'error.notifications.loadFailed'
	},
	'search.failed': {
		id: 'error.search.failed'
	},
	'push.unsupported': {
		id: 'error.push.unsupported'
	},
	'push.permission_denied': {
		id: 'error.push.permissionDenied'
	},
	'push.vapid_failed': {
		id: 'error.push.vapidFailed'
	},
	'push.subscribe_failed': {
		id: 'error.push.subscribeFailed'
	},
	'push.test_failed': {
		id: 'error.push.testFailed'
	},
	'push.sync_http_error': {
		id: 'error.push.syncHttp'
	},
	'push.sync_network_error': {
		id: 'error.push.syncNetwork'
	},
	'push.check_failed': {
		id: 'error.push.checkFailed'
	},
	'push.unknown_error': {
		id: 'error.push.unknown'
	}
})

export const channelNotificationMessages = defineMessages({
	normalLabel: {
		id: 'channel.notifications.mode.normal.label'
	},
	normalDescription: {
		id: 'channel.notifications.mode.normal.description'
	},
	silentLabel: {
		id: 'channel.notifications.mode.silent.label'
	},
	silentDescription: {
		id: 'channel.notifications.mode.silent.description'
	},
	offLabel: {
		id: 'channel.notifications.mode.off.label'
	},
	offDescription: {
		id: 'channel.notifications.mode.off.description'
	}
})
