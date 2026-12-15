import { useCallback, useMemo, useState } from 'react'
import { Button, ListItem, ListRadioGroup, ListRadioItem, ListSection, Modal, Page, Toggle, useToast } from '@nuage/ui'
import { Check } from 'lucide-react'
import { useIntl } from 'react-intl'
import { usePushSettings, type PushToastEvent } from '../hooks/usePushSettings'
import { formatAppError } from '../i18n/errors'
import type { MessageId } from '../i18n/t'
import { useT } from '../i18n/useT'
import { botDisplayName, useChatActions, useChatState } from '../state/chatStore'
import { setPreference, usePreference } from '../state/preferences'
import { SUPPORTED_LOCALES, type Locale } from '../types/i18n'
import { resolveLocale } from '../utils/locale'
import { isViewportDebugEnabled, setViewportDebugEnabled } from '../utils/viewportDebug'

const WEBHOOK_CURL_EXAMPLE = `curl -X POST http://monitoring-pwa-backend.nuage-monitoring-stack.svc.cluster.local/webhook/channels/general \\
  -H "Content-Type: application/json" \\
  -d '{"username": "Deploy Bot", "text": "**デプロイ完了**\\nアプリを更新した。", "level": "info", "url": "https://argocd.wpcapp.net", "details": "revision: abc1234"}'`

const LOCALE_NAME_MESSAGE_IDS = {
	ja: 'locale.name.ja',
	en: 'locale.name.en'
} as const satisfies Record<Locale, MessageId>

export default function SettingsPage() {
	const intl = useIntl()
	const t = useT()
	const storedLocale = usePreference('locale')
	const locale = useMemo(() => resolveLocale(storedLocale), [storedLocale])
	const user = useChatState((s) => s.user)
	const bots = useChatState((s) => s.bots)
	const { logout } = useChatActions()
	const toast = useToast()

	const handlePushEvent = useCallback(
		(event: PushToastEvent) => {
			if (event.kind === 'error') {
				toast(formatAppError(t, event.error) ?? '', 'warn')
				return
			}
			switch (event.kind) {
				case 'subscribed':
					toast(t('settings.notifications.subscribedToast'), 'success')
					break
				case 'unsubscribed':
					toast(t('settings.notifications.unsubscribedToast'))
					break
				case 'test_sent':
					toast(t('settings.notifications.testSentToast'), 'success')
					break
			}
		},
		[t, toast]
	)

	const { pushSupported, subscribed, checking, busy, sendingTest, logEntries, togglePush, sendTest } =
		usePushSettings(handlePushEvent)

	const [confirmLogout, setConfirmLogout] = useState(false)
	const [loggingOut, setLoggingOut] = useState(false)

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(WEBHOOK_CURL_EXAMPLE)
			toast(t('settings.webhook.copiedToast'))
		} catch {
			toast(t('settings.webhook.copyFailedToast'), 'warn')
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

	const pushToggleLabel = t('settings.notifications.pushToggleLabel')
	const viewportDebugLabel = t('settings.developer.viewportDebugLabel')

	return (
		<Page title={t('settings.title')}>
			<ListSection title={t('settings.account.title')}>
				<ListItem
					title={t('settings.account.nameLabel')}
					loading={!user}
					end={<span className="settings-value">{user?.display_name}</span>}
				/>
				{bots.map((b) => (
					<ListItem
						key={b.user_id}
						title={botDisplayName(b)}
						end={
							<span className="settings-value">
								{t(b.online ? 'common.online' : 'common.offline')}
							</span>
						}
					/>
				))}
			</ListSection>

			<ListRadioGroup
				title={t('settings.language.title')}
				footer={t('settings.language.note')}
			>
				{SUPPORTED_LOCALES.map((item) => {
					const isSelected = item.code === locale
					return (
						<ListRadioItem
							key={item.code}
							value={item.code}
							title={t(LOCALE_NAME_MESSAGE_IDS[item.code])}
							checked={isSelected}
							end={isSelected ? <Check size={16} className="settings-check" aria-hidden="true" /> : undefined}
							onChange={() => setPreference('locale', item.code)}
						/>
					)
				})}
			</ListRadioGroup>

			<ListSection
				title={t('settings.notifications.title')}
				footer={pushSupported ? undefined : t('error.push.unsupported')}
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
					title={<span className="settings-link">{t('settings.notifications.sendTestLabel')}</span>}
					loading={sendingTest}
					onClick={() =>
						void sendTest({
							title: t('settings.notifications.testPayload.title'),
							body: t('settings.notifications.testPayload.text')
						})
					}
				/>
			</ListSection>

			<ListSection title={t('settings.webhook.title')}>
				<div className="settings-code nui-selectable">
					<pre className="code-sample">{WEBHOOK_CURL_EXAMPLE}</pre>
				</div>
				<ListItem
					title={<span className="settings-link">{t('common.copy')}</span>}
					onClick={() => void handleCopy()}
				/>
			</ListSection>

			<ListSection title={t('settings.developer.title')}>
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
				<ListSection title={t('settings.logs.title')}>
					{logEntries.map((entry, i) => {
						const timeText = intl.formatTime(entry.timestamp, {
							hour: '2-digit',
							minute: '2-digit',
							second: '2-digit'
						})
						const errorText = formatAppError(t, entry.error) ?? ''
						const msg =
							entry.error.code === 'push.check_failed' ||
							entry.error.code === 'push.sync_http_error' ||
							entry.error.code === 'push.sync_network_error'
								? errorText
								: t('settings.logs.errorText', { message: errorText })
						return <ListItem key={i} title={<span className="log-line">{`[${timeText}] ${msg}`}</span>} />
					})}
				</ListSection>
			)}

			<div className="logout-area">
				<Button variant="danger" block onClick={() => setConfirmLogout(true)}>
					{t('settings.logout.label')}
				</Button>
			</div>

			<Modal
				open={confirmLogout}
				onClose={() => {
					if (!loggingOut) setConfirmLogout(false)
				}}
				title={t('settings.logout.confirm.title')}
				footer={
					<>
						<Button disabled={loggingOut} onClick={() => setConfirmLogout(false)}>
							{t('common.cancel')}
						</Button>
						<Button variant="danger" loading={loggingOut} onClick={() => void handleLogout()}>
							{t('settings.logout.label')}
						</Button>
					</>
				}
			>
				<p className="settings-note">{t('settings.logout.confirm.note')}</p>
			</Modal>
		</Page>
	)
}
