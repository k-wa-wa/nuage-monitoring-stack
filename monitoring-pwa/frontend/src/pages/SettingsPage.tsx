import { useCallback, useMemo, useState } from 'react'
import { Button, ListItem, ListSection, Modal, Page, Toggle, useToast } from '@nuage/ui'
import { Check } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { usePushSettings, type PushToastKey } from '../hooks/usePushSettings'
import { formatAppError } from '../i18n/errors'
import { commonMessages, localeNameMessages } from '../i18n/messages'
import { botDisplayName, useChatActions, useChatState } from '../state/chatStore'
import { setPreference, usePreference } from '../state/preferences'
import { SUPPORTED_LOCALES, type AppError } from '../types/i18n'
import { resolveLocale } from '../utils/locale'
import { isViewportDebugEnabled, setViewportDebugEnabled } from '../utils/viewportDebug'

const WEBHOOK_CURL_EXAMPLE = `curl -X POST http://monitoring-pwa-backend.nuage-monitoring-stack.svc.cluster.local/webhook/channels/general \\
  -H "Content-Type: application/json" \\
  -d '{"username": "Deploy Bot", "text": "**デプロイ完了**\\nアプリを更新した。", "level": "info", "url": "https://argocd.wpcapp.net", "details": "revision: abc1234"}'`

const messages = defineMessages<{
	title: {}
	account: {}
	accountName: {}
	languageSection: {}
	languageFooter: {}
	notifications: {}
	notificationsUnsupported: {}
	pushToggle: {}
	sendTest: {}
	testNotificationTitle: {}
	testNotificationBody: {}
	pushSubscribedToast: {}
	pushUnsubscribedToast: {}
	pushTestSentToast: {}
	webhook: {}
	copiedToast: {}
	copyFailedToast: {}
	developer: {}
	viewportDebug: {}
	logs: {}
	logErrorPrefix: { message: string }
	logout: {}
	logoutConfirmTitle: {}
	logoutConfirmNote: {}
}>({
	title: {
		id: 'settings.title',
		defaultMessage: '設定'
	},
	account: {
		id: 'settings.account',
		defaultMessage: 'アカウント'
	},
	accountName: {
		id: 'settings.accountName',
		defaultMessage: '名前'
	},
	languageSection: {
		id: 'settings.language.section',
		defaultMessage: '表示言語'
	},
	languageFooter: {
		id: 'settings.language.footer',
		defaultMessage: '表示言語を切り替えると画面にすぐ反映される。'
	},
	notifications: {
		id: 'settings.notifications',
		defaultMessage: '通知'
	},
	notificationsUnsupported: {
		id: 'settings.notificationsUnsupported',
		defaultMessage: 'このブラウザは Web Push に対応していない。iPhone ではホーム画面に追加して開くと使える。'
	},
	pushToggle: {
		id: 'settings.pushToggle',
		defaultMessage: 'プッシュ通知を受け取る'
	},
	sendTest: {
		id: 'settings.sendTest',
		defaultMessage: 'テスト通知を送る'
	},
	testNotificationTitle: {
		id: 'settings.testNotificationTitle',
		defaultMessage: 'テスト通知'
	},
	testNotificationBody: {
		id: 'settings.testNotificationBody',
		defaultMessage: 'これは Nuage Notify からのテスト通知である。'
	},
	pushSubscribedToast: {
		id: 'settings.pushSubscribedToast',
		defaultMessage: '通知を受け取るように登録した。'
	},
	pushUnsubscribedToast: {
		id: 'settings.pushUnsubscribedToast',
		defaultMessage: '通知の登録を解除した。'
	},
	pushTestSentToast: {
		id: 'settings.pushTestSentToast',
		defaultMessage: 'テスト通知の送信を頼んだ。'
	},
	webhook: {
		id: 'settings.webhook',
		defaultMessage: 'Webhook で通知を送る'
	},
	copiedToast: {
		id: 'settings.copiedToast',
		defaultMessage: 'コピーした'
	},
	copyFailedToast: {
		id: 'settings.copyFailedToast',
		defaultMessage: 'コピーできなかった。'
	},
	developer: {
		id: 'settings.developer',
		defaultMessage: '開発'
	},
	viewportDebug: {
		id: 'settings.viewportDebug',
		defaultMessage: '画面の計測表示'
	},
	logs: {
		id: 'settings.logs',
		defaultMessage: 'ログ'
	},
	logErrorPrefix: {
		id: 'settings.logErrorPrefix',
		defaultMessage: 'エラー: {message}'
	},
	logout: {
		id: 'settings.logout',
		defaultMessage: 'ログアウト'
	},
	logoutConfirmTitle: {
		id: 'settings.logoutConfirmTitle',
		defaultMessage: 'ログアウトする？'
	},
	logoutConfirmNote: {
		id: 'settings.logoutConfirmNote',
		defaultMessage: 'もう一度使うには合言葉が要る。'
	}
})

export default function SettingsPage() {
	const intl = useIntl()
	const storedLocale = usePreference('locale')
	const locale = useMemo(() => resolveLocale(storedLocale), [storedLocale])
	const user = useChatState((s) => s.user)
	const bots = useChatState((s) => s.bots)
	const { logout } = useChatActions()
	const toast = useToast()

	const formatPushToast = useCallback(
		(key: PushToastKey) => {
			switch (key) {
				case 'subscribed':
					return intl.formatMessage(messages.pushSubscribedToast)
				case 'unsubscribed':
					return intl.formatMessage(messages.pushUnsubscribedToast)
				case 'test_sent':
					return intl.formatMessage(messages.pushTestSentToast)
			}
		},
		[intl]
	)

	const formatPushError = useCallback(
		(err: AppError) => formatAppError(intl, err) ?? '',
		[intl]
	)

	const testPayload = useMemo(
		() => ({
			title: intl.formatMessage(messages.testNotificationTitle),
			body: intl.formatMessage(messages.testNotificationBody)
		}),
		[intl]
	)

	const { pushSupported, subscribed, checking, busy, sendingTest, logEntries, togglePush, sendTest } =
		usePushSettings(toast, {
			formatToast: formatPushToast,
			formatError: formatPushError,
			testPayload
		})

	const [confirmLogout, setConfirmLogout] = useState(false)
	const [loggingOut, setLoggingOut] = useState(false)

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(WEBHOOK_CURL_EXAMPLE)
			toast(intl.formatMessage(messages.copiedToast))
		} catch {
			toast(intl.formatMessage(messages.copyFailedToast), 'warn')
		}
	}

	const handleLogout = async () => {
		if (loggingOut) return
		setLoggingOut(true)
		try {
			await logout()
		} finally {
			setLoggingOut(false)
		}
	}

	const pushToggleLabel = intl.formatMessage(messages.pushToggle)
	const viewportDebugLabel = intl.formatMessage(messages.viewportDebug)

	return (
		<Page title={intl.formatMessage(messages.title)}>
			<ListSection title={intl.formatMessage(messages.account)}>
				<ListItem
					title={intl.formatMessage(messages.accountName)}
					loading={!user}
					end={<span className="settings-value">{user?.display_name}</span>}
				/>
				{bots.map((b) => (
					<ListItem
						key={b.user_id}
						title={botDisplayName(b)}
						end={
							<span className="settings-value">
								{intl.formatMessage(b.online ? commonMessages.online : commonMessages.offline)}
							</span>
						}
					/>
				))}
			</ListSection>

			<ListSection
				title={intl.formatMessage(messages.languageSection)}
				footer={intl.formatMessage(messages.languageFooter)}
			>
				{SUPPORTED_LOCALES.map((item) => {
					const isSelected = item.code === locale
					return (
						<ListItem
							key={item.code}
							title={intl.formatMessage(localeNameMessages[item.code])}
							selected={isSelected}
							end={isSelected ? <Check size={16} className="settings-check" aria-hidden="true" /> : undefined}
							onClick={() => setPreference('locale', item.code)}
						/>
					)
				})}
			</ListSection>

			<ListSection
				title={intl.formatMessage(messages.notifications)}
				footer={pushSupported ? undefined : intl.formatMessage(messages.notificationsUnsupported)}
			>
				<ListItem
					title={pushToggleLabel}
					end={
						<Toggle
							label={pushToggleLabel}
							checked={subscribed}
							loading={checking || busy}
							disabled={!pushSupported}
							onChange={(v) => void togglePush(v)}
						/>
					}
				/>
				<ListItem
					title={<span className="settings-link">{intl.formatMessage(messages.sendTest)}</span>}
					loading={sendingTest}
					onClick={() => void sendTest()}
				/>
			</ListSection>

			<ListSection title={intl.formatMessage(messages.webhook)}>
				<div className="settings-code nui-selectable">
					<pre className="code-sample">{WEBHOOK_CURL_EXAMPLE}</pre>
				</div>
				<ListItem
					title={<span className="settings-link">{intl.formatMessage(commonMessages.copy)}</span>}
					onClick={() => void handleCopy()}
				/>
			</ListSection>

			<ListSection title={intl.formatMessage(messages.developer)}>
				<ListItem
					title={viewportDebugLabel}
					end={
						<Toggle
							label={viewportDebugLabel}
							checked={isViewportDebugEnabled()}
							onChange={(v) => setViewportDebugEnabled(v)}
						/>
					}
				/>
			</ListSection>

			{logEntries.length > 0 && (
				<ListSection title={intl.formatMessage(messages.logs)}>
					{logEntries.map((entry, i) => {
						const timeText = intl.formatTime(entry.timestamp, {
							hour: '2-digit',
							minute: '2-digit',
							second: '2-digit'
						})
						const errorText = formatAppError(intl, entry.error) ?? ''
						const msg =
							entry.error.code === 'push.check_failed' ||
							entry.error.code === 'push.sync_http_error' ||
							entry.error.code === 'push.sync_network_error'
								? errorText
								: intl.formatMessage(messages.logErrorPrefix, { message: errorText })
						return <ListItem key={i} title={<span className="log-line">{`[${timeText}] ${msg}`}</span>} />
					})}
				</ListSection>
			)}

			<div className="logout-area">
				<Button variant="danger" block onClick={() => setConfirmLogout(true)}>
					{intl.formatMessage(messages.logout)}
				</Button>
			</div>

			<Modal
				open={confirmLogout}
				onClose={() => {
					if (!loggingOut) setConfirmLogout(false)
				}}
				title={intl.formatMessage(messages.logoutConfirmTitle)}
				footer={
					<>
						<Button disabled={loggingOut} onClick={() => setConfirmLogout(false)}>
							{intl.formatMessage(commonMessages.cancel)}
						</Button>
						<Button variant="danger" loading={loggingOut} onClick={() => void handleLogout()}>
							{intl.formatMessage(messages.logout)}
						</Button>
					</>
				}
			>
				<p className="settings-note">{intl.formatMessage(messages.logoutConfirmNote)}</p>
			</Modal>
		</Page>
	)
}
