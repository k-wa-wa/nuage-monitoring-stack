import { useCallback, useMemo, useState } from 'react'
import { Button, ListItem, ListRadioGroup, ListRadioItem, ListSection, Modal, Page, Toggle, useToast } from '@nuage/ui'
import { Check } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { usePushSettings, type PushToastEvent } from '../hooks/usePushSettings'
import { formatAppError } from '../i18n/errors'
import { commonMessages, localeNameMessages } from '../i18n/messages'
import { botDisplayName, useChatActions, useChatState } from '../state/chatStore'
import { setPreference, usePreference } from '../state/preferences'
import { SUPPORTED_LOCALES } from '../types/i18n'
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
		id: 'settings.title'
	},
	account: {
		id: 'settings.account'
	},
	accountName: {
		id: 'settings.accountName'
	},
	languageSection: {
		id: 'settings.language.section'
	},
	languageFooter: {
		id: 'settings.language.footer'
	},
	notifications: {
		id: 'settings.notifications'
	},
	notificationsUnsupported: {
		id: 'settings.notificationsUnsupported'
	},
	pushToggle: {
		id: 'settings.pushToggle'
	},
	sendTest: {
		id: 'settings.sendTest'
	},
	pushSubscribedToast: {
		id: 'settings.pushSubscribedToast'
	},
	pushUnsubscribedToast: {
		id: 'settings.pushUnsubscribedToast'
	},
	pushTestSentToast: {
		id: 'settings.pushTestSentToast'
	},
	webhook: {
		id: 'settings.webhook'
	},
	copiedToast: {
		id: 'settings.copiedToast'
	},
	copyFailedToast: {
		id: 'settings.copyFailedToast'
	},
	developer: {
		id: 'settings.developer'
	},
	viewportDebug: {
		id: 'settings.viewportDebug'
	},
	logs: {
		id: 'settings.logs'
	},
	logErrorPrefix: {
		id: 'settings.logErrorPrefix'
	},
	logout: {
		id: 'settings.logout'
	},
	logoutConfirmTitle: {
		id: 'settings.logoutConfirmTitle'
	},
	logoutConfirmNote: {
		id: 'settings.logoutConfirmNote'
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

	const handlePushEvent = useCallback(
		(event: PushToastEvent) => {
			if (event.kind === 'error') {
				toast(formatAppError(intl, event.error) ?? '', 'warn')
				return
			}
			switch (event.kind) {
				case 'subscribed':
					toast(intl.formatMessage(messages.pushSubscribedToast), 'success')
					break
				case 'unsubscribed':
					toast(intl.formatMessage(messages.pushUnsubscribedToast))
					break
				case 'test_sent':
					toast(intl.formatMessage(messages.pushTestSentToast), 'success')
					break
			}
		},
		[intl, toast]
	)

	const { pushSupported, subscribed, checking, busy, sendingTest, logEntries, togglePush, sendTest } =
		usePushSettings(handlePushEvent)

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

			<ListRadioGroup
				title={intl.formatMessage(messages.languageSection)}
				footer={intl.formatMessage(messages.languageFooter)}
			>
				{SUPPORTED_LOCALES.map((item) => {
					const isSelected = item.code === locale
					return (
						<ListRadioItem
							key={item.code}
							value={item.code}
							title={intl.formatMessage(localeNameMessages[item.code])}
							checked={isSelected}
							end={isSelected ? <Check size={16} className="settings-check" aria-hidden="true" /> : undefined}
							onChange={() => setPreference('locale', item.code)}
						/>
					)
				})}
			</ListRadioGroup>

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
