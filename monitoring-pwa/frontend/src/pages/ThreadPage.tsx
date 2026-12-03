import { useEffect, useMemo, useRef, useState } from 'react'
import { BackButton, Button, EmptyState, IconButton, LoadingState, Page, useIsWide } from '@nuage/ui'
import { useIsTopPage } from '@nuage/ui/router'
import { X } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { useNavigate, useParams } from 'react-router-dom'
import Composer from '../components/Composer'
import MessageRow from '../components/MessageRow'
import MessageTimeline from '../components/MessageTimeline'
import NewMessagesButton from '../components/NewMessagesButton'
import NotificationDetailPanel from '../components/NotificationDetailPanel'
import { useChatScroll } from '../hooks/useChatScroll'
import { formatAppError } from '../i18n/errors'
import { commonMessages } from '../i18n/messages'
import { channelPath, useTabBase } from '../routes/paths'
import { channelTitle, threadKey, useChatActions, useChatState } from '../state/chatStore'
import { useBotNamesByUserId, useChannelsById } from '../state/selectors'
import type { AppError } from '../types/i18n'
import { messageToUnified } from '../utils/notification'
import { GRAFANA_BASE_URL } from '../utils/url'

const EMPTY: never[] = []

const messages = defineMessages({
	title: {
		id: 'thread.title',
		defaultMessage: 'スレッド'
	},
	close: {
		id: 'thread.close',
		defaultMessage: 'スレッドを閉じる'
	},
	composerPlaceholder: {
		id: 'thread.composerPlaceholder',
		defaultMessage: 'スレッドに返信'
	},
	notFound: {
		id: 'thread.notFound',
		defaultMessage: 'このスレッドは見つからなかった。'
	},
	noReplies: {
		id: 'thread.noReplies',
		defaultMessage: '返信はまだない'
	}
})

export default function ThreadPage() {
	const intl = useIntl()
	const { channelId = '', ts = '' } = useParams<{ channelId: string; ts: string }>()
	const { loadThread, postMessage, enterChannel } = useChatActions()
	const user = useChatState((s) => s.user)
	const bots = useChatState((s) => s.bots)
	const channel = useChatState((s) => s.channels.find((c) => c.id === channelId))
	const data = useChatState((s) => s.threadData[threadKey(channelId, ts)])
	const channelsById = useChannelsById()
	const botNamesByUserId = useBotNamesByUserId()
	const base = useTabBase()
	const isTop = useIsTopPage()
	const isWide = useIsWide()
	const navigate = useNavigate()
	const parent = data?.parent ?? null
	const replies = data?.replies ?? EMPTY
	const [sendError, setSendError] = useState<AppError | null>(null)
	const scrollRef = useRef<HTMLDivElement | null>(null)

	useEffect(() => {
		if (channelId && ts) void loadThread(channelId, ts)
	}, [channelId, ts, loadThread])

	useEffect(() => {
		if (!isTop || !channelId) return
		return enterChannel(channelId)
	}, [isTop, channelId, enterChannel])

	const itemIds = useMemo(() => (parent ? [parent.ts, ...replies.map((r) => r.ts)] : []), [parent, replies])
	const { handleScroll, hasNewMessages, scrollToBottom, stickToBottomOnNext } = useChatScroll({
		scrollRef,
		itemIds,
		hasMore: false,
		loadingOlder: false,
		onLoadOlder: () => {}
	})

	const unified = parent && (parent.details || parent.url || parent.source_kind) ? messageToUnified(parent) : null

	const handleSend = async (text: string) => {
		setSendError(null)
		stickToBottomOnNext()
		const res = await postMessage(channelId, text, ts)
		if (!res.ok) setSendError(res.error ?? { code: 'chat.send_network_error' })
		return res.ok
	}

	// PC の横並びでは右の列に出すので、戻るの代わりに閉じる (スレッドを閉じて元の画面に戻る)
	const close = () => navigate(base === '/tabs/home' ? channelPath(base, channelId) : base)

	return (
		<Page
			className="chat-page"
			title={intl.formatMessage(messages.title)}
			subtitle={channelTitle(channel, bots)}
			start={isWide ? undefined : <BackButton />}
			end={
				isWide ? (
					<IconButton
						label={intl.formatMessage(messages.close)}
						icon={<X size={18} aria-hidden="true" />}
						onClick={close}
					/>
				) : undefined
			}
			scrollRef={scrollRef}
			onScroll={handleScroll}
			footer={
				<Composer
					placeholder={intl.formatMessage(messages.composerPlaceholder)}
					onSend={handleSend}
					bots={bots}
					error={formatAppError(intl, sendError)}
				/>
			}
		>
			<div className="chat-inner">
				{!data?.loaded && !parent ? (
					data?.error ? (
						<EmptyState>
							<p>{formatAppError(intl, data.error)}</p>
							<div className="empty-action">
								<Button onClick={() => void loadThread(channelId, ts)}>
									{intl.formatMessage(commonMessages.reload)}
								</Button>
							</div>
						</EmptyState>
					) : (
						<LoadingState />
					)
				) : !parent ? (
					<EmptyState>{intl.formatMessage(messages.notFound)}</EmptyState>
				) : (
					<>
						<MessageRow
							message={parent}
							currentUserId={user?.id ?? ''}
							currentUserName={user?.display_name ?? ''}
							botNamesByUserId={botNamesByUserId}
							channelsById={channelsById}
						/>
						{unified && (
							<div className="thread-detail">
								<NotificationDetailPanel item={unified} grafanaBase={GRAFANA_BASE_URL} />
							</div>
						)}
						<div className="replies-divider" role="separator">
							<span>
								{replies.length > 0
									? intl.formatMessage(commonMessages.repliesCount, { count: replies.length })
									: intl.formatMessage(messages.noReplies)}
							</span>
						</div>
						<MessageTimeline
							messages={replies}
							currentUserId={user?.id ?? ''}
							currentUserName={user?.display_name ?? ''}
							botNamesByUserId={botNamesByUserId}
							channelsById={channelsById}
						/>
					</>
				)}
			</div>
			<NewMessagesButton visible={hasNewMessages} onClick={() => scrollToBottom(true)} />
		</Page>
	)
}
