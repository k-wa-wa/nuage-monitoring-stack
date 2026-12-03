import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import { AlertTriangle, Bell, Bot, CheckCircle2, CircleAlert, Info, MessageSquare, XCircle } from 'lucide-react'
import { Button, Modal } from '@nuage/ui'
import { defineMessages, useIntl } from 'react-intl'
import { Link, useNavigate } from 'react-router-dom'
import MessageReactions from './MessageReactions'
import SlackRichText from './SlackRichText'
import { commonMessages } from '../i18n/messages'
import { formatMessageTime } from '../utils/date'
import type { ChatMessage } from '../types/chat'

const messages = defineMessages({
	viewDetails: {
		id: 'message.viewDetails',
		defaultMessage: '詳細を見る'
	},
	openThread: {
		id: 'message.openThread',
		defaultMessage: 'スレッドを開く'
	},
	actionsTitle: {
		id: 'message.actionsTitle',
		defaultMessage: 'メッセージの操作'
	}
})

const LONG_PRESS_MS = 500
const LONG_PRESS_MOVE_PX = 10

interface MessageRowProps {
	message: ChatMessage
	currentUserId: string
	currentUserName: string
	botNamesByUserId?: Record<string, string>
	channelsById?: Record<string, string>
	// スレッドへのリンクを出すか (チャンネル画面のみ)
	threadLink?: string
	// 直前と同じ投稿者が続く場合は、アイコンと名前を省いて詰める (Slack と同じ)
	compact?: boolean
}

// 操作シートのプレビュー用に、Markdown の記号を落とした 1 行のテキストにする
function messageSourceText(message: ChatMessage): string {
	if (message.text.trim()) return message.text
	if (!Array.isArray(message.blocks)) return ''
	const parts: string[] = []
	for (const block of message.blocks) {
		if (!block || typeof block !== 'object') continue
		if (block.text && typeof block.text.text === 'string') parts.push(block.text.text)
		if (Array.isArray(block.fields)) {
			for (const f of block.fields) {
				if (f && typeof f.text === 'string') parts.push(f.text)
			}
		}
		if (Array.isArray(block.elements)) {
			for (const el of block.elements) {
				if (el && typeof el.text === 'string') parts.push(el.text)
			}
		}
	}
	return parts.join(' ')
}

function plainPreview(message: ChatMessage): string {
	return messageSourceText(message)
		.replace(/```[^\n]*\n?/g, '')
		.replace(/`([^`]*)`/g, '$1')
		.replace(/<([^>|]+)\|([^>]+)>/g, '$2')
		.replace(/<([^>]+)>/g, '$1')
		.replace(/[*_~]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}

type Avatar = { icon?: LucideIcon; initial?: string; tone: 'accent' | 'success' | 'warn' | 'blocked' | 'muted' | 'self' }

function avatarFor(msg: ChatMessage, isSelf: boolean, initial: string): Avatar {
	if (msg.source_kind === 'alert') {
		return msg.alert_status === 'resolved' ? { icon: CheckCircle2, tone: 'success' } : { icon: CircleAlert, tone: 'warn' }
	}
	if (msg.bot_id) {
		switch (msg.level) {
			case 'error':
				return { icon: XCircle, tone: 'warn' }
			case 'warning':
				return { icon: AlertTriangle, tone: 'blocked' }
			case 'success':
				return { icon: CheckCircle2, tone: 'success' }
			default:
				return msg.source_kind === 'notification' ? { icon: Bell, tone: 'accent' } : { icon: Bot, tone: 'accent' }
		}
	}
	if (isSelf) return { initial, tone: 'self' }
	return { icon: Info, tone: 'muted' }
}

// Slack と同じく、アイコン・名前・時刻・本文を左寄せで並べるメッセージ行である。
export default function MessageRow({
	message,
	currentUserId,
	currentUserName,
	botNamesByUserId,
	channelsById,
	threadLink,
	compact = false
}: MessageRowProps) {
	const intl = useIntl()
	const isSelf = !message.bot_id && message.user_id === currentUserId
	const resolvedBotName = message.user_id ? botNamesByUserId?.[message.user_id] : undefined
	const author =
		message.username ||
		(message.bot_id
			? resolvedBotName || intl.formatMessage(commonMessages.botAuthorFallback)
			: currentUserName || intl.formatMessage(commonMessages.userAuthorFallback))
	const avatar = avatarFor(message, isSelf, (author || '?').slice(0, 1).toUpperCase())
	const replyCount = message.reply_count || 0
	const hasDetail = Boolean(message.details || message.url)
	const hasThreadAction = Boolean(threadLink)
	const navigate = useNavigate()
	const [sheetOpen, setSheetOpen] = useState(false)
	const pressTimer = useRef<number | null>(null)
	const pressStart = useRef<{ x: number; y: number } | null>(null)
	const longPressFired = useRef(false)

	useEffect(() => {
		return () => {
			if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
		}
	}, [])

	const clearPressTimer = () => {
		if (pressTimer.current !== null) {
			window.clearTimeout(pressTimer.current)
			pressTimer.current = null
		}
	}

	// 触れる画面では右上の操作帯を出さず、長押しの操作シートからスレッドを開く
	const handlePointerDown = (e: ReactPointerEvent<HTMLElement>) => {
		if (!threadLink || sheetOpen || e.pointerType !== 'touch' || e.button !== 0) return
		if (!e.isPrimary) {
			clearPressTimer()
			return
		}
		const target = e.target as HTMLElement | null
		if (target?.closest('a, button, input, textarea, select, [role="button"]')) return
		clearPressTimer()
		longPressFired.current = false
		pressStart.current = { x: e.clientX, y: e.clientY }
		pressTimer.current = window.setTimeout(() => {
			pressTimer.current = null
			longPressFired.current = true
			window.getSelection()?.removeAllRanges()
			setSheetOpen(true)
		}, LONG_PRESS_MS)
	}

	const handlePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
		if (!e.isPrimary || pressTimer.current === null || !pressStart.current) return
		const dx = e.clientX - pressStart.current.x
		const dy = e.clientY - pressStart.current.y
		if (dx * dx + dy * dy > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) clearPressTimer()
	}

	const handlePointerEnd = () => {
		clearPressTimer()
		pressStart.current = null
	}

	// 長押しでブラウザ標準のメニューが出ないようにする (リンクは除く)
	const handleContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
		if (!threadLink) return
		const target = e.target as HTMLElement | null
		if (target?.closest('a')) return
		if (longPressFired.current || window.matchMedia?.('(pointer: coarse)').matches) e.preventDefault()
	}

	// 長押しの後に指を離した時のクリックで、下のリンクが誤って開かないようにする
	const handleClickCapture = (e: ReactMouseEvent<HTMLElement>) => {
		if (!longPressFired.current) return
		longPressFired.current = false
		e.preventDefault()
		e.stopPropagation()
	}

	const closeSheet = () => {
		longPressFired.current = false
		setSheetOpen(false)
		window.getSelection()?.removeAllRanges()
	}

	const openThread = () => {
		if (!threadLink) return
		longPressFired.current = false
		setSheetOpen(false)
		navigate(threadLink)
	}

	const previewText = threadLink && sheetOpen ? plainPreview(message) : ''
	const openThreadLabel = intl.formatMessage(messages.openThread)
	const parsedCreatedAt = new Date(message.created_at)
	const timeTooltip = Number.isNaN(parsedCreatedAt.getTime())
		? message.created_at
		: intl.formatDate(parsedCreatedAt, { dateStyle: 'medium', timeStyle: 'medium' })

	return (
		<>
			<article
				id={`chat-msg-${message.ts}`}
				data-msg-ts={message.ts}
				className={`msg-row ${compact ? 'compact' : ''} ${hasThreadAction ? 'has-actions' : ''} ${message.level ? `level-${message.level}` : ''}`}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerEnd}
				onPointerCancel={handlePointerEnd}
				onPointerLeave={handlePointerEnd}
				onContextMenu={handleContextMenu}
				onClickCapture={handleClickCapture}
			>
				<div className="msg-gutter">
					{compact ? (
						<time className="msg-gutter-time" dateTime={message.created_at}>
							{formatMessageTime(message.created_at, true, undefined, intl.locale)}
						</time>
					) : (
						<div className={`msg-avatar tone-${avatar.tone}`} aria-hidden="true">
							{avatar.icon ? <avatar.icon size={18} /> : avatar.initial}
						</div>
					)}
				</div>
				<div className="msg-main">
					{!compact && (
						<div className="msg-meta">
							<span className="msg-author">{author}</span>
							{message.bot_id && <span className="msg-app-badge">APP</span>}
							<time className="msg-time" dateTime={message.created_at} title={timeTooltip}>
								{formatMessageTime(message.created_at, false, undefined, intl.locale)}
							</time>
						</div>
					)}
					{message.alert_status && (
						<span className={`msg-status ${message.alert_status === 'firing' ? 'firing' : 'resolved'}`}>
							{intl.formatMessage(
								message.alert_status === 'firing'
									? commonMessages.alertFiring
									: commonMessages.alertResolved
							)}
						</span>
					)}
					<div className="msg-body nui-selectable">
						<SlackRichText
							text={message.text}
							blocks={message.blocks}
							botNamesByUserId={botNamesByUserId}
							channelsById={channelsById}
						/>
					</div>
					<MessageReactions reactions={message.reactions} />
					{threadLink && (replyCount > 0 || hasDetail) && (
						<Link to={threadLink} className="msg-thread-link">
							<MessageSquare size={13} aria-hidden="true" />
							{replyCount > 0
								? intl.formatMessage(commonMessages.repliesCount, { count: replyCount })
								: intl.formatMessage(messages.viewDetails)}
						</Link>
					)}
				</div>
				{threadLink && (
					<div className="msg-actions">
						<Link
							to={threadLink}
							className="nui-icon-button nui-pressable msg-action"
							aria-label={openThreadLabel}
							title={openThreadLabel}
						>
							<MessageSquare size={16} aria-hidden="true" />
						</Link>
					</div>
				)}
			</article>
			{threadLink && (
				<Modal open={sheetOpen} onClose={closeSheet} title={intl.formatMessage(messages.actionsTitle)}>
					<div className="msg-sheet-preview">
						<div className="msg-sheet-meta">
							<span className="msg-sheet-author">{author}</span>
							<time className="msg-sheet-time" dateTime={message.created_at}>
								{formatMessageTime(message.created_at, false, undefined, intl.locale)}
							</time>
						</div>
						{previewText && <div className="msg-sheet-text">{previewText}</div>}
					</div>
					<Button block icon={<MessageSquare size={16} aria-hidden="true" />} onClick={openThread}>
						{openThreadLabel}
					</Button>
				</Modal>
			)}
		</>
	)
}
