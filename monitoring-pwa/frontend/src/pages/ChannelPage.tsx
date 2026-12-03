import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BackButton, Button, EmptyState, IconButton, LoadingState, Page, Spinner, useToast } from '@nuage/ui'
import { useIsTopPage } from '@nuage/ui/router'
import { ChevronRight } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { useParams } from 'react-router-dom'
import ChannelDetailsModal, { ChannelNotificationIcon } from '../components/ChannelDetailsModal'
import Composer from '../components/Composer'
import MessageTimeline from '../components/MessageTimeline'
import NewMessagesButton from '../components/NewMessagesButton'
import { useChatScroll } from '../hooks/useChatScroll'
import { formatAppError } from '../i18n/errors'
import { channelNotificationMessages, commonMessages } from '../i18n/messages'
import { threadPath, useTabBase } from '../routes/paths'
import {
	botDisplayName,
	channelNotificationMode,
	channelTitle,
	useChatActions,
	useChatState
} from '../state/chatStore'
import { useBotNamesByUserId, useChannelsById } from '../state/selectors'
import type { ChannelNotificationMode } from '../types/chat'
import type { AppError } from '../types/i18n'

const EMPTY: never[] = []

const messages = defineMessages<{
	composerPlaceholder: { target: string }
	dmOfflineNotice: { botName: string }
	dmIntro: { botName: string }
	channelIntro: { title: string }
	dmEmpty: { botName: string }
	channelEmpty: {}
	openDetails: { title: string }
	notificationButtonLabel: { title: string; mode: string }
	notificationSavedToast: { title: string; mode: string }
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
	},
	openDetails: {
		id: 'channel.openDetails',
		defaultMessage: '{title} の詳細を開く'
	},
	notificationButtonLabel: {
		id: 'channel.notificationButtonLabel',
		defaultMessage: '{title} の通知設定（現在: {mode}）'
	},
	notificationSavedToast: {
		id: 'channel.notificationSavedToast',
		defaultMessage: '{title} の通知を「{mode}」にした。'
	}
})

export default function ChannelPage() {
	const intl = useIntl()
	const toast = useToast()
	const { channelId = '' } = useParams<{ channelId: string }>()
	const { loadChannel, loadOlder, postMessage, updateChannelNotificationMode, enterChannel } = useChatActions()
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
	const [modalState, setModalState] = useState<{
		channelId: string
		view: 'details' | 'notifications'
		fromDetails: boolean
	} | null>(null)
	const [saving, setSaving] = useState<{ channelId: string; mode: ChannelNotificationMode } | null>(null)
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
	const subtitle = isDm
		? dmBot
			? intl.formatMessage(dmBot.online ? commonMessages.online : commonMessages.offline)
			: undefined
		: channel?.topic
	const notifMode = channelNotificationMode(channel)
	const modeLabel = (m: ChannelNotificationMode) =>
		intl.formatMessage(
			channelNotificationMessages[m === 'silent' ? 'silentLabel' : m === 'off' ? 'offLabel' : 'normalLabel']
		)

	const modalOpen = modalState !== null && modalState.channelId === channelId
	const modalView = modalState?.view ?? 'details'
	const openedFromDetails = modalState?.fromDetails ?? false
	const savingMode = saving?.channelId === channelId ? saving.mode : null

	const closeModal = useCallback(() => setModalState(null), [])

	const openDetailsModal = () => {
		if (!channelId) return
		setModalState({ channelId, view: 'details', fromDetails: true })
	}

	const openNotificationsDirect = () => {
		if (!channelId) return
		setModalState({ channelId, view: 'notifications', fromDetails: false })
	}

	const handleSelectNotificationMode = async (nextMode: ChannelNotificationMode) => {
		if (!channelId || nextMode === notifMode || savingMode !== null) return
		setSaving({ channelId, mode: nextMode })
		const res = await updateChannelNotificationMode(channelId, nextMode)
		setSaving((cur) => (cur?.channelId === channelId && cur.mode === nextMode ? null : cur))
		if (res.ok) {
			toast(
				intl.formatMessage(messages.notificationSavedToast, {
					title,
					mode: modeLabel(nextMode)
				}),
				'success'
			)
		} else {
			toast(formatAppError(intl, res.error) ?? '', 'warn')
		}
	}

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
			title={
				channel ? (
					<button
						type="button"
						className="channel-title-button nui-pressable"
						onClick={openDetailsModal}
						aria-label={intl.formatMessage(messages.openDetails, { title })}
						aria-haspopup="dialog"
					>
						<span className="channel-title-text">{title}</span>
						<ChevronRight size={14} className="channel-title-chevron" aria-hidden="true" />
					</button>
				) : (
					title
				)
			}
			subtitle={subtitle}
			start={<BackButton />}
			end={
				channel ? (
					<IconButton
						className="channel-notif-button"
						data-mode={notifMode}
						label={intl.formatMessage(messages.notificationButtonLabel, {
							title,
							mode: modeLabel(notifMode)
						})}
						icon={<ChannelNotificationIcon mode={notifMode} size={18} />}
						onClick={openNotificationsDirect}
					/>
				) : undefined
			}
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
			<ChannelDetailsModal
				open={modalOpen && Boolean(channel)}
				view={modalView}
				canGoBackToDetails={openedFromDetails}
				channel={channel}
				title={title}
				subtitle={subtitle}
				mode={notifMode}
				savingMode={savingMode}
				onClose={closeModal}
				onOpenNotifications={() =>
					setModalState((cur) => (cur ? { ...cur, view: 'notifications' } : null))
				}
				onBackToDetails={() =>
					setModalState((cur) => (cur ? { ...cur, view: 'details' } : null))
				}
				onSelectMode={(nextMode) => void handleSelectNotificationMode(nextMode)}
			/>
		</Page>
	)
}
