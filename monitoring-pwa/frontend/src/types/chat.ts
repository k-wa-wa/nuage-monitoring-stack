export interface AuthUser {
	id: string
	name: string
	display_name: string
}

export interface BotInfo {
	id: string
	user_id: string
	name: string
	display_name: string
	online: boolean
}

export type ChannelNotificationMode = 'normal' | 'silent' | 'off'

export interface Channel {
	id: string
	name: string
	is_channel: boolean
	is_im: boolean
	dm_user_id?: string
	dm_bot_user_id?: string
	topic?: string
	purpose?: string
	created_at: string
	unread_count: number
	last_read_ts?: string
	latest_ts?: string
	notification_mode?: ChannelNotificationMode
}

export interface SlackTextObject {
	type: 'mrkdwn' | 'plain_text' | string
	text: string
}

export interface SlackBlock {
	type: 'section' | 'context' | 'divider' | string
	text?: SlackTextObject
	fields?: SlackTextObject[]
	elements?: SlackTextObject[]
}

// メッセージは (channel_id, ts) で識別する (Slack と同じ)。DB の id は API に出ない
export interface ChatMessage {
	channel_id: string
	ts: string
	thread_ts?: string
	user_id?: string
	bot_id?: string
	username: string
	text: string
	blocks?: SlackBlock[]
	level?: 'info' | 'success' | 'warning' | 'error' | string
	source_kind?: 'alert' | 'notification' | string
	details?: string
	url?: string
	alert_status?: 'firing' | 'resolved' | string
	fired_at?: string
	resolved_at?: string
	reply_count?: number
	latest_reply?: string
	// Slack と同じ形。リアクションが無ければ省かれる
	reactions?: Reaction[]
	created_at: string
	updated_at: string
}

export interface Reaction {
	name: string
	users: string[]
	count: number
}

export interface SearchResult {
	channel_id: string
	channel_name: string
	is_im: boolean
	dm_bot_user_id?: string
	message: ChatMessage
}

export type AlertFilter = 'all' | 'firing' | 'resolved'

// アラート・通知一覧の 1 件 (スレッドの親メッセージ)
export interface FeedItem {
	channel_id: string
	channel_name: string
	message: ChatMessage
}

export interface AlertsResponse {
	items: FeedItem[]
	has_more: boolean
	firing_count: number
}

export interface NotificationsResponse {
	items: FeedItem[]
	has_more: boolean
}

export interface BootstrapResponse {
	user: AuthUser
	channels: Channel[]
	bots: BotInfo[]
}
