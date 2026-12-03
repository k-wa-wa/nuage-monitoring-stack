import { useEffect, useMemo, useRef, useState } from 'react'
import { BackButton, Button, EmptyState, LoadingState, Page, Spinner } from '@nuage/ui'
import { useIsTopPage } from '@nuage/ui/router'
import { defineMessages, useIntl } from 'react-intl'
import { useParams } from 'react-router-dom'
import Composer from '../components/Composer'
import MessageTimeline from '../components/MessageTimeline'
import NewMessagesButton from '../components/NewMessagesButton'
import { useChatScroll } from '../hooks/useChatScroll'
import { formatAppError } from '../i18n/errors'
import { commonMessages } from '../i18n/messages'
import { threadPath, useTabBase } from '../routes/paths'
import { botDisplayName, channelTitle, useChatActions, useChatState } from '../state/chatStore'
import { useBotNamesByUserId, useChannelsById } from '../state/selectors'
import type { AppError } from '../types/i18n'

const EMPTY: never[] = []

const messages = defineMessages<{
	composerPlaceholder: { target: string }
	dmOfflineNotice: { botName: string }
	dmIntro: { botName: string }
	channelIntro: { title: string }
	dmEmpty: { botName: string }
	channelEmpty: {}
}>({
	composerPlaceholder: {
		id: 'channel.composerPlaceholder',
		defaultMessage: '{target} へのメッセージ'
	},
	dmOfflineNotice: {
		id: 'channel.dmOfflineNotice',
		defaultMessage: '{botName} はオフライン。送ったメッセージは残るが、すぐには返事が来ない。'
	},
	dmIntro: {
		id: 'channel.dmIntro',
		defaultMessage: '{botName} とのダイレクトメッセージの始まり'
	},
	channelIntro: {
		id: 'channel.channelIntro',
		defaultMessage: '{title} チャンネルの始まり'
	},
	dmEmpty: {
		id: 'channel.dmEmpty',
		defaultMessage: 'まだメッセージはない。{botName} に話しかけてみよう。'
	},
	channelEmpty: {
		id: 'channel.channelEmpty',
		defaultMessage: 'まだメッセージはない。通知が届くとここに並ぶ。'
	}
})

export default function ChannelPage() {
	const intl = useIntl()
	const { channelId = '' } = useParams<{ channelId: string }>()
	const { loadChannel, loadOlder, postMessage, enterChannel } = useChatActions()
	const user = useChatState((s) => s.user)
	const bots = useChatState((s) => s.bots)
	const channel = useChatState((s) => s.channels.find((c) => c.id === channelId))
	const data = useChatState((s) => s.channelData[channelId])
	const channelsById = useChannelsById()
	const botNamesByUserId = useBotNamesByUserId()
	const base = useTabBase()
	const isTop = useIsTopPage()
	const messageList = data?.messages ?? EMPTY
	const [sendError, setSendError] = useState<AppError | null>(null)
	const scrollRef = useRef<HTMLDivElement | null>(null)

	useEffect(() => {
		if (channelId) void loadChannel(channelId)
	}, [channelId, loadChannel])

	// いちばん手前に見えている間だけ「表示中」にする (未読を数えず、既読にする)
	useEffect(() => {
		if (!isTop || !channelId) return
		return enterChannel(channelId)
	}, [isTop, channelId, enterChannel])

	const itemIds = useMemo(() => messageList.map((m) => m.ts), [messageList])
	const { handleScroll, hasNewMessages, scrollToBottom, stickToBottomOnNext } = useChatScroll({
		scrollRef,
		itemIds,
		hasMore: Boolean(data?.hasMore),
		loadingOlder: Boolean(data?.loadingOlder),
		onLoadOlder: () => void loadOlder(channelId)
	})

	const title = channelTitle(channel, bots) || intl.formatMessage(commonMessages.loading)
	const isDm = Boolean(channel?.is_im)
	const dmBot = isDm ? bots.find((b) => b.user_id === channel?.dm_bot_user_id) : undefined
	const dmBotName = dmBot ? botDisplayName(dmBot) : channel?.name || intl.formatMessage(commonMessages.botFallback)
	const placeholder = intl.formatMessage(messages.composerPlaceholder, {
		target: isDm ? dmBotName : title
	})

	const handleSend = async (text: string) => {
		setSendError(null)
		stickToBottomOnNext()
		const res = await postMessage(channelId, text)
		if (!res.ok) setSendError(res.error ?? { code: 'chat.send_network_error' })
		return res.ok
	}

	return (
		<Page
			className="chat-page"
			title={title}
			subtitle={
				isDm
					? dmBot
						? intl.formatMessage(dmBot.online ? commonMessages.online : commonMessages.offline)
						: undefined
					: channel?.topic
			}
			start={<BackButton />}
			scrollRef={scrollRef}
			onScroll={handleScroll}
			footer={
				<Composer
					placeholder={placeholder}
					onSend={handleSend}
					bots={bots}
					error={formatAppError(intl, sendError)}
					notice={
						isDm && dmBot && !dmBot.online
							? intl.formatMessage(messages.dmOfflineNotice, { botName: dmBotName })
							: null
					}
				/>
			}
		>
			<div className="chat-inner">
				<div className="timeline-top">
					{data?.loadingOlder && <Spinner size={16} />}
					{data && !data.hasMore && data.loaded && channel && (
						<div className="channel-intro">
							<div className="channel-intro-title">{title}</div>
							<div className="channel-intro-text">
								{isDm
									? intl.formatMessage(messages.dmIntro, { botName: dmBotName })
									: intl.formatMessage(messages.channelIntro, { title })}
							</div>
						</div>
					)}
				</div>
				{!data?.loaded ? (
					data?.error ? (
						<EmptyState>
							<p>{formatAppError(intl, data.error)}</p>
							<div className="empty-action">
								<Button onClick={() => void loadChannel(channelId)}>
									{intl.formatMessage(commonMessages.reload)}
								</Button>
							</div>
						</EmptyState>
					) : (
						<LoadingState />
					)
				) : messageList.length === 0 ? (
					<EmptyState>
						{isDm
							? intl.formatMessage(messages.dmEmpty, { botName: dmBotName })
							: intl.formatMessage(messages.channelEmpty)}
					</EmptyState>
				) : (
					<MessageTimeline
						messages={messageList}
						currentUserId={user?.id ?? ''}
						currentUserName={user?.display_name ?? ''}
						botNamesByUserId={botNamesByUserId}
						channelsById={channelsById}
						threadLinkFor={(m) => threadPath(base, channelId, m.ts)}
					/>
				)}
			</div>
			<NewMessagesButton visible={hasNewMessages} onClick={() => scrollToBottom(true)} />
		</Page>
	)
}
