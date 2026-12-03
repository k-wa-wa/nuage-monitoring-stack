import { Badge, ListItem, ListSection, SearchField } from '@nuage/ui'
import { Bell, Bot, CircleAlert, Hash, Settings } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { formatAppError } from '../i18n/errors'
import { commonMessages, navMessages, uiMessages } from '../i18n/messages'
import { formatMessageTime } from '../utils/date'
import type { BotInfo, Channel, SearchResult } from '../types/chat'
import type { AppError } from '../types/i18n'
import { ChannelNotificationIcon } from './ChannelDetailsModal'

const messages = defineMessages({
	searchPlaceholder: {
		id: 'channelNav.searchPlaceholder',
		defaultMessage: '検索'
	},
	searchResults: {
		id: 'channelNav.searchResults',
		defaultMessage: '検索結果'
	},
	searchNoResults: {
		id: 'channelNav.searchNoResults',
		defaultMessage: '見つからなかった'
	},
	channels: {
		id: 'channelNav.channels',
		defaultMessage: 'チャンネル'
	},
	channelsEmpty: {
		id: 'channelNav.channelsEmpty',
		defaultMessage: 'チャンネルはまだない'
	},
	dms: {
		id: 'channelNav.dms',
		defaultMessage: 'ダイレクトメッセージ'
	},
	dmsEmpty: {
		id: 'channelNav.dmsEmpty',
		defaultMessage: 'DM はまだない'
	}
})

function stripMarkup(text: string): string {
	return text
		.replace(/<[^>]+>/g, '')
		.replace(/[*_~`>#]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}

interface ChannelNavProps {
	channels: Channel[]
	bots: BotInfo[]
	channelsLoading?: boolean
	query: string
	onQueryChange: (query: string) => void
	searchResults: SearchResult[] | null
	searching: boolean
	searchError?: AppError | string | null
	channelLinkFor: (channelId: string) => string
	threadLinkFor: (channelId: string, ts: string) => string
	/** 今開いているパス (PC の横並びで選択中を示す) */
	activePath?: string
	/** 通知・設定への行も出すか (PC の横並びのサイドバー) */
	withAppLinks?: boolean
	firingCount?: number
}

function labelForBot(bot: BotInfo): string {
	return bot.display_name || bot.name
}

/** 検索・チャンネル・DM の一覧である。スマホのホームタブと、PC のサイドバーで使う純粋な表示部品。 */
export default function ChannelNav({
	channels,
	bots,
	channelsLoading = false,
	query,
	onQueryChange,
	searchResults,
	searching,
	searchError,
	channelLinkFor,
	threadLinkFor,
	activePath,
	withAppLinks = false,
	firingCount = 0
}: ChannelNavProps) {
	const intl = useIntl()
	const hasQuery = query.trim() !== ''
	const isActive = (path: string) => activePath === path || Boolean(activePath?.startsWith(path + '/'))
	const publicChannels = channels.filter((c) => c.is_channel && !c.is_im)
	const dms = channels.filter((c) => c.is_im)
	const botsByUserId = new Map(bots.map((b) => [b.user_id, b]))
	const channelsById = new Map(channels.map((c) => [c.id, c]))
	const resolvedSearchError = formatAppError(intl, searchError)

	return (
		<div className="channel-nav">
			<div className="channel-nav-search">
				<SearchField
					value={query}
					onChange={onQueryChange}
					placeholder={intl.formatMessage(messages.searchPlaceholder)}
				/>
			</div>

			{hasQuery ? (
				<ListSection title={intl.formatMessage(messages.searchResults)} loading={searching}>
					{resolvedSearchError ? (
						<ListItem title={resolvedSearchError} />
					) : searching && (!searchResults || searchResults.length === 0) ? (
						<>
							<ListItem loading />
							<ListItem loading />
						</>
					) : searchResults && searchResults.length === 0 ? (
						<ListItem title={intl.formatMessage(messages.searchNoResults)} />
					) : (
						(searchResults ?? []).map((r) => {
							const dmBotId = r.dm_bot_user_id || channelsById.get(r.channel_id)?.dm_bot_user_id
							const dmBot = dmBotId ? botsByUserId.get(dmBotId) : undefined
							const channelLabel = r.is_im ? (dmBot ? labelForBot(dmBot) : r.channel_name) : `# ${r.channel_name}`
							return (
								<ListItem
									key={`${r.channel_id}-${r.message.ts}`}
									className="search-result-item"
									to={threadLinkFor(r.channel_id, r.message.thread_ts || r.message.ts)}
									title={
										<>
											{channelLabel}
											<span className="search-result-author"> · {r.message.username}</span>
										</>
									}
									subtitle={stripMarkup(r.message.text)}
									end={
										<span className="search-result-time">
											{formatMessageTime(r.message.created_at, false, undefined, intl.locale)}
										</span>
									}
								/>
							)
						})
					)}
				</ListSection>
			) : (
				<>
					<ListSection title={intl.formatMessage(messages.channels)} loading={channelsLoading}>
						{channelsLoading ? (
							<>
								<ListItem loading />
								<ListItem loading />
							</>
						) : publicChannels.length === 0 ? (
							<ListItem title={intl.formatMessage(messages.channelsEmpty)} />
						) : (
							publicChannels.map((ch) => {
								const path = channelLinkFor(ch.id)
								const mode = ch.notification_mode || 'normal'
								return (
									<ListItem
										key={ch.id}
										className="channel-item"
										to={path}
										selected={isActive(path)}
										emphasized={ch.unread_count > 0}
										start={<Hash size={16} />}
										title={ch.name}
										end={
											<span className="channel-nav-end">
												{mode !== 'normal' && (
													<span className="channel-nav-notif-icon" data-mode={mode}>
														<ChannelNotificationIcon mode={mode} size={14} />
													</span>
												)}
												<Badge
													count={ch.unread_count}
													label={intl.formatMessage(uiMessages.badgeCount, { count: ch.unread_count })}
												/>
											</span>
										}
									/>
								)
							})
						)}
					</ListSection>

					{(channelsLoading || bots.length > 0) && (
						<ListSection title={intl.formatMessage(messages.dms)} loading={channelsLoading}>
							{channelsLoading ? (
								<ListItem loading />
							) : dms.length === 0 ? (
								<ListItem title={intl.formatMessage(messages.dmsEmpty)} />
							) : (
								dms.map((ch) => {
									const path = channelLinkFor(ch.id)
									const dmBot = ch.dm_bot_user_id ? botsByUserId.get(ch.dm_bot_user_id) : undefined
									const online = Boolean(dmBot?.online)
									const mode = ch.notification_mode || 'normal'
									return (
										<ListItem
											key={ch.id}
											className="channel-item"
											to={path}
											selected={isActive(path)}
											emphasized={ch.unread_count > 0}
											start={
												<span className="dm-avatar">
													<Bot size={14} />
													<span className="dm-presence" data-online={online ? 'true' : 'false'} />
												</span>
											}
											title={dmBot ? labelForBot(dmBot) : ch.name}
											subtitle={
												dmBot
													? intl.formatMessage(online ? commonMessages.online : commonMessages.offline)
													: undefined
											}
											end={
												<span className="channel-nav-end">
													{mode !== 'normal' && (
														<span className="channel-nav-notif-icon" data-mode={mode}>
															<ChannelNotificationIcon mode={mode} size={14} />
														</span>
													)}
													<Badge
														count={ch.unread_count}
														label={intl.formatMessage(uiMessages.badgeCount, { count: ch.unread_count })}
													/>
												</span>
											}
										/>
									)
								})
							)}
						</ListSection>
					)}

					{withAppLinks && (
						<ListSection>
							<ListItem
								to="/tabs/alerts"
								selected={isActive('/tabs/alerts')}
								start={<CircleAlert size={16} />}
								title={intl.formatMessage(navMessages.alerts)}
								end={
									<Badge
										count={firingCount}
										label={intl.formatMessage(uiMessages.badgeCount, { count: firingCount })}
									/>
								}
							/>
							<ListItem
								to="/tabs/notifications"
								selected={isActive('/tabs/notifications')}
								start={<Bell size={16} />}
								title={intl.formatMessage(navMessages.notifications)}
							/>
							<ListItem
								to="/tabs/settings"
								selected={isActive('/tabs/settings')}
								start={<Settings size={16} />}
								title={intl.formatMessage(navMessages.settings)}
							/>
						</ListSection>
					)}
				</>
			)}
		</div>
	)
}
