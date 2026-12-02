import { Button, Chip, EmptyState, ListItem, ListSection } from '@nuage/ui'
import { AlertTriangle, Bell, CheckCircle2, CircleAlert, XCircle } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { commonMessages } from '../i18n/messages'
import type { ChatMessage, FeedItem } from '../types/chat'
import { formatMessageTime } from '../utils/date'
import { parseResolutionDuration, summarizeFeedMessage } from '../utils/feed'

const messages = defineMessages<{
	resolvedInSeconds: { seconds: number }
	resolvedInMinutes: { minutes: number }
	resolvedInHoursMinutes: { hours: number; minutes: number }
}>({
	resolvedInSeconds: {
		id: 'feed.resolvedInSeconds',
		defaultMessage: '{seconds, plural, other{{seconds, number}秒で解決}}'
	},
	resolvedInMinutes: {
		id: 'feed.resolvedInMinutes',
		defaultMessage: '{minutes, plural, other{{minutes, number}分で解決}}'
	},
	resolvedInHoursMinutes: {
		id: 'feed.resolvedInHoursMinutes',
		defaultMessage: '{hours, number}時間{minutes, number}分で解決'
	}
})

function iconFor(m: ChatMessage) {
	if (m.source_kind === 'alert') {
		return m.alert_status === 'firing' ? (
			<CircleAlert size={18} className="tone-warn" />
		) : (
			<CheckCircle2 size={18} className="tone-success" />
		)
	}
	switch (m.level) {
		case 'error':
			return <XCircle size={18} className="tone-warn" />
		case 'warning':
			return <AlertTriangle size={18} className="tone-blocked" />
		case 'success':
			return <CheckCircle2 size={18} className="tone-success" />
		default:
			return <Bell size={18} className="tone-accent" />
	}
}

interface ThreadFeedListProps {
	items: FeedItem[] | null
	loading: boolean
	error: string | null
	emptyText: string
	onReload: () => void
	linkFor: (channelId: string, ts: string) => string
}

/** アラート・通知一覧で共通利用するスレッドフィード描画部品。 */
export default function ThreadFeedList({
	items,
	loading,
	error,
	emptyText,
	onReload,
	linkFor
}: ThreadFeedListProps) {
	const intl = useIntl()
	if (error && (!items || items.length === 0)) {
		return (
			<EmptyState>
				<p>{error}</p>
				<div className="empty-action">
					<Button onClick={onReload}>{intl.formatMessage(commonMessages.reload)}</Button>
				</div>
			</EmptyState>
		)
	}
	if (items && items.length === 0) {
		return <EmptyState>{emptyText}</EmptyState>
	}
	if (!items) {
		return null
	}
	return (
		<ListSection loading={loading}>
			{items.map(({ channel_id, channel_name, message: m }) => {
				const { title, body } = summarizeFeedMessage(m.text)
				const duration = m.source_kind === 'alert' ? parseResolutionDuration(m.fired_at, m.resolved_at) : null
				const resolvedIn = duration
					? duration.unit === 'seconds'
						? intl.formatMessage(messages.resolvedInSeconds, { seconds: duration.seconds })
						: duration.unit === 'minutes'
							? intl.formatMessage(messages.resolvedInMinutes, { minutes: duration.minutes })
							: intl.formatMessage(messages.resolvedInHoursMinutes, {
									hours: duration.hours,
									minutes: duration.minutes
								})
					: null
				return (
					<ListItem
						key={`${channel_id}-${m.ts}`}
						className="feed-item"
						to={linkFor(channel_id, m.ts)}
						start={iconFor(m)}
						title={
							<span className="feed-head">
								<span className="feed-title">{title}</span>
								{m.source_kind === 'alert' && m.alert_status && (
									<Chip tone={m.alert_status === 'firing' ? 'warn' : 'success'}>
										{intl.formatMessage(
											m.alert_status === 'firing'
												? commonMessages.alertFiring
												: commonMessages.alertResolved
										)}
									</Chip>
								)}
							</span>
						}
						subtitle={
							<span className="feed-sub">
								<span className="feed-source"># {channel_name}</span>
								{body ? ` · ${body}` : ''}
								{resolvedIn ? ` · ${resolvedIn}` : ''}
							</span>
						}
						end={
							<span className="feed-time">
								{formatMessageTime(m.fired_at || m.created_at, false, undefined, intl.locale)}
							</span>
						}
					/>
				)
			})}
		</ListSection>
	)
}
