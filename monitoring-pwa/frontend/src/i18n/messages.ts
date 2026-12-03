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
		id: 'common.reload',
		defaultMessage: '再読み込み'
	},
	cancel: {
		id: 'common.cancel',
		defaultMessage: 'キャンセル'
	},
	copy: {
		id: 'common.copy',
		defaultMessage: 'コピー'
	},
	online: {
		id: 'common.online',
		defaultMessage: 'オンライン'
	},
	offline: {
		id: 'common.offline',
		defaultMessage: 'オフライン'
	},
	loading: {
		id: 'common.loading',
		defaultMessage: '読み込み中'
	},
	alertFiring: {
		id: 'common.alert.firing',
		defaultMessage: '発生中'
	},
	alertResolved: {
		id: 'common.alert.resolved',
		defaultMessage: '解決済み'
	},
	today: {
		id: 'common.date.today',
		defaultMessage: '今日'
	},
	yesterday: {
		id: 'common.date.yesterday',
		defaultMessage: '昨日'
	},
	botFallback: {
		id: 'common.botFallback',
		defaultMessage: 'bot'
	},
	botAuthorFallback: {
		id: 'common.botAuthorFallback',
		defaultMessage: 'Bot'
	},
	userAuthorFallback: {
		id: 'common.userAuthorFallback',
		defaultMessage: 'User'
	},
	repliesCount: {
		id: 'common.repliesCount',
		defaultMessage: '{count, plural, other{{count, number} 件の返信}}'
	}
})

export const navMessages = defineMessages({
	home: {
		id: 'nav.home',
		defaultMessage: 'ホーム'
	},
	alerts: {
		id: 'nav.alerts',
		defaultMessage: 'アラート'
	},
	notifications: {
		id: 'nav.notifications',
		defaultMessage: '通知'
	},
	settings: {
		id: 'nav.settings',
		defaultMessage: '設定'
	},
	emptyChannelHint: {
		id: 'nav.emptyChannelHint',
		defaultMessage: '左の一覧からチャンネルを選んでほしい。'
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
		id: 'ui.back',
		defaultMessage: '戻る'
	},
	close: {
		id: 'ui.close',
		defaultMessage: '閉じる'
	},
	loading: {
		id: 'ui.loading',
		defaultMessage: '読み込み中'
	},
	search: {
		id: 'ui.search',
		defaultMessage: '検索'
	},
	clear: {
		id: 'ui.clear',
		defaultMessage: '消す'
	},
	tabs: {
		id: 'ui.tabs',
		defaultMessage: 'タブ'
	},
	resizeAside: {
		id: 'ui.resizeAside',
		defaultMessage: 'スレッドペインの幅を調整'
	},
	badgeCount: {
		id: 'ui.badgeCount',
		defaultMessage: '{count, plural, other{{count, number} 件}}'
	}
})

export const localeNameMessages = defineMessages<Record<Locale, {}>>({
	ja: {
		id: 'locale.name.ja',
		defaultMessage: '日本語'
	},
	en: {
		id: 'locale.name.en',
		defaultMessage: 'English'
	}
})

export const externalLinkMessages = defineMessages<Record<ExternalLinkKind, {}>>({
	logs: {
		id: 'details.link.logs',
		defaultMessage: 'ログを確認 (Grafana)'
	},
	grafana: {
		id: 'details.link.grafana',
		defaultMessage: 'Grafanaで確認'
	},
	prometheus: {
		id: 'details.link.prometheus',
		defaultMessage: 'Prometheusで確認'
	},
	dashboard: {
		id: 'details.link.dashboard',
		defaultMessage: 'ダッシュボードを開く'
	},
	runbook: {
		id: 'details.link.runbook',
		defaultMessage: 'Runbookを開く'
	},
	target_app: {
		id: 'details.link.targetApp',
		defaultMessage: '対象アプリを開く'
	}
})

export const errorMessages = defineMessages<Record<AppErrorCode, { status?: number; detail?: string }>>({
	'auth.rate_limited': {
		id: 'error.auth.rateLimited',
		defaultMessage: 'ログインの試行が多すぎる。少し待ってからもう一度試してほしい。'
	},
	'auth.invalid_passphrase': {
		id: 'error.auth.invalidPassphrase',
		defaultMessage: '合言葉が正しくない。'
	},
	'auth.http_error': {
		id: 'error.auth.http',
		defaultMessage: 'ログインに失敗した (HTTP {status})。'
	},
	'auth.network_error': {
		id: 'error.auth.network',
		defaultMessage: 'サーバーにつながらなかった。'
	},
	'chat.session_expired': {
		id: 'error.chat.sessionExpired',
		defaultMessage: 'ログインが切れた。もう一度ログインしてほしい。'
	},
	'chat.channel_load_failed': {
		id: 'error.chat.channelLoadFailed',
		defaultMessage: 'メッセージを読み込めなかった。'
	},
	'chat.thread_load_failed': {
		id: 'error.chat.threadLoadFailed',
		defaultMessage: 'スレッドを読み込めなかった。'
	},
	'chat.send_http_error': {
		id: 'error.chat.sendHttp',
		defaultMessage: '送信に失敗した (HTTP {status})。'
	},
	'chat.send_network_error': {
		id: 'error.chat.sendNetwork',
		defaultMessage: 'ネットワークエラーで送信できなかった。接続を確かめて再送してほしい。'
	},
	'chat.channel_notification_save_failed': {
		id: 'error.chat.channelNotificationSaveFailed',
		defaultMessage: 'チャンネルの通知設定を保存できなかった (HTTP {status})。'
	},
	'alerts.load_failed': {
		id: 'error.alerts.loadFailed',
		defaultMessage: 'アラートを読み込めなかった。'
	},
	'notifications.load_failed': {
		id: 'error.notifications.loadFailed',
		defaultMessage: '通知を読み込めなかった。'
	},
	'search.failed': {
		id: 'error.search.failed',
		defaultMessage: '検索できなかった。'
	},
	'push.unsupported': {
		id: 'error.push.unsupported',
		defaultMessage: 'このブラウザは Web Push に対応していない (iOS はホーム画面に追加して開く必要がある)。'
	},
	'push.permission_denied': {
		id: 'error.push.permissionDenied',
		defaultMessage: '通知が許可されなかった: {detail}'
	},
	'push.vapid_failed': {
		id: 'error.push.vapidFailed',
		defaultMessage: 'VAPID 公開鍵の取得に失敗した。'
	},
	'push.subscribe_failed': {
		id: 'error.push.subscribeFailed',
		defaultMessage: 'サーバーへの購読登録に失敗した。'
	},
	'push.test_failed': {
		id: 'error.push.testFailed',
		defaultMessage: '送信要求に失敗した: HTTP {status}'
	},
	'push.sync_http_error': {
		id: 'error.push.syncHttp',
		defaultMessage: '購読情報の同期に失敗した: HTTP {status}'
	},
	'push.sync_network_error': {
		id: 'error.push.syncNetwork',
		defaultMessage: '購読情報の同期に失敗した: {detail}'
	},
	'push.check_failed': {
		id: 'error.push.checkFailed',
		defaultMessage: '購読の確認に失敗した: {detail}'
	},
	'push.unknown_error': {
		id: 'error.push.unknown',
		defaultMessage: '{detail}'
	}
})

export const channelNotificationMessages = defineMessages({
	normalLabel: {
		id: 'channel.notifications.mode.normal.label',
		defaultMessage: '通常'
	},
	normalDescription: {
		id: 'channel.notifications.mode.normal.description',
		defaultMessage: '音と振動は端末の通知設定に従う'
	},
	silentLabel: {
		id: 'channel.notifications.mode.silent.label',
		defaultMessage: '無音'
	},
	silentDescription: {
		id: 'channel.notifications.mode.silent.description',
		defaultMessage: '通知を表示し、音と振動は鳴らさない'
	},
	offLabel: {
		id: 'channel.notifications.mode.off.label',
		defaultMessage: 'オフ'
	},
	offDescription: {
		id: 'channel.notifications.mode.off.description',
		defaultMessage: 'このチャンネルのプッシュ通知を送らない'
	}
})
