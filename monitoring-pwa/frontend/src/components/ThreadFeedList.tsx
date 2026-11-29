import { Button, Chip, EmptyState, ListItem, ListSection } from '@nuage/ui'
import { AlertTriangle, Bell, CheckCircle2, CircleAlert, XCircle } from 'lucide-react'
import type { ChatMessage, FeedItem } from '../types/chat'
import { formatMessageTime } from '../utils/date'
import { formatResolutionDuration, summarizeFeedMessage } from '../utils/feed'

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
	if (error && (!items || items.length === 0)) {
		return (
			<EmptyState>
				<p>{error}</p>
				<div className="empty-action">
					<Button onClick={onReload}>再読み込み</Button>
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
				const resolvedIn = m.source_kind === 'alert' ? formatResolutionDuration(m.fired_at, m.resolved_at) : null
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
										{m.alert_status === 'firing' ? '発生中' : '解決済み'}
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
						end={<span className="feed-time">{formatMessageTime(m.fired_at || m.created_at)}</span>}
					/>
				)
			})}
		</ListSection>
	)
}
