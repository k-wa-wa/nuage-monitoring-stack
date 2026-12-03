import { Fragment } from 'react'
import { useIntl } from 'react-intl'
import MessageRow from './MessageRow'
import { commonMessages } from '../i18n/messages'
import { classifyDayLabel, dayKey } from '../utils/date'
import type { ChatMessage } from '../types/chat'

interface MessageTimelineProps {
	messages: ChatMessage[]
	currentUserId: string
	currentUserName: string
	botNamesByUserId?: Record<string, string>
	channelsById: Record<string, string>
	// メッセージからスレッド画面への URL を作る。渡さなければスレッドへのリンクを出さない。
	threadLinkFor?: (msg: ChatMessage) => string
}

const GROUP_WINDOW_MS = 5 * 60 * 1000

function authorKey(m: ChatMessage): string {
	return m.bot_id ? `bot:${m.bot_id}:${m.username}` : `user:${m.user_id ?? ''}`
}

// 日付の区切り線を入れ、同じ人が 5 分以内に続けた投稿はまとめて詰める (Slack と同じ)。
export default function MessageTimeline({
	messages,
	currentUserId,
	currentUserName,
	botNamesByUserId,
	channelsById,
	threadLinkFor
}: MessageTimelineProps) {
	const intl = useIntl()
	const renderDayLabel = (isoString: string) => {
		const part = classifyDayLabel(isoString)
		if (part.kind === 'today') return intl.formatMessage(commonMessages.today)
		if (part.kind === 'yesterday') return intl.formatMessage(commonMessages.yesterday)
		if (part.kind === 'same_year') {
			return intl.formatDate(part.date, { month: 'long', day: 'numeric', weekday: 'short' })
		}
		return intl.formatDate(part.date, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
	}

	return (
		<div className="timeline">
			{messages.map((msg, i) => {
				const prev = i > 0 ? messages[i - 1] : null
				const newDay = !prev || dayKey(prev.created_at) !== dayKey(msg.created_at)
				const prevHasThread = prev ? Boolean(prev.reply_count || prev.details || prev.url) : false
				const compact =
					!newDay &&
					prev !== null &&
					!prevHasThread &&
					!msg.source_kind &&
					authorKey(prev) === authorKey(msg) &&
					new Date(msg.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_WINDOW_MS
				return (
					<Fragment key={msg.ts}>
						{newDay && (
							<div className="day-divider" role="separator">
								<span>{renderDayLabel(msg.created_at)}</span>
							</div>
						)}
						<MessageRow
							message={msg}
							currentUserId={currentUserId}
							currentUserName={currentUserName}
							botNamesByUserId={botNamesByUserId}
							channelsById={channelsById}
							threadLink={threadLinkFor?.(msg)}
							compact={compact}
						/>
					</Fragment>
				)
			})}
		</div>
	)
}
