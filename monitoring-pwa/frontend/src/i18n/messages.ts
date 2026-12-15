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
		id: 'common.alertStatus.firing'
	},
	alertResolved: {
		id: 'common.alertStatus.resolved'
	},
	today: {
		id: 'common.date.today'
	},
	yesterday: {
		id: 'common.date.yesterday'
	},
	botFallback: {
		id: 'common.fallbackName.bot'
	},
	userAuthorFallback: {
		id: 'common.fallbackName.user'
	},
	repliesCount: {
		id: 'common.repliesCount'
	}
})

export const navMessages = defineMessages({
	home: {
		id: 'app.nav.homeLabel'
	},
	alerts: {
		id: 'alerts.title'
	},
	notifications: {
		id: 'notifications.title'
	},
	settings: {
		id: 'settings.title'
	},
	emptyChannelHint: {
		id: 'app.detail.empty'
	}
})

export const uiMessages = defineMessages<{
	back: {}
	close: {}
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
		id: 'notificationDetail.links.logs.label'
	},
	grafana: {
		id: 'notificationDetail.links.grafana.label'
	},
	prometheus: {
		id: 'notificationDetail.links.prometheus.label'
	},
	dashboard: {
		id: 'notificationDetail.links.dashboard.label'
	},
	runbook: {
		id: 'notificationDetail.links.runbook.label'
	},
	target_app: {
		id: 'notificationDetail.links.targetApp.label'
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
		id: 'channelDetails.notifications.normal.label'
	},
	normalDescription: {
		id: 'channelDetails.notifications.normal.description'
	},
	silentLabel: {
		id: 'channelDetails.notifications.silent.label'
	},
	silentDescription: {
		id: 'channelDetails.notifications.silent.description'
	},
	offLabel: {
		id: 'channelDetails.notifications.off.label'
	},
	offDescription: {
		id: 'channelDetails.notifications.off.description'
	}
})
