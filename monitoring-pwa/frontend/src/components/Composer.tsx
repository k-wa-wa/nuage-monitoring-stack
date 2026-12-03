import { useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { IconButton, TextArea } from '@nuage/ui'
import { ArrowUp } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { commonMessages } from '../i18n/messages'
import type { BotInfo } from '../types/chat'
import { applyMentionInsertion, filterMentionBots, findActiveMention } from '../utils/mention'

const messages = defineMessages({
	mentionSuggestions: {
		id: 'composer.mentionSuggestions',
		defaultMessage: 'メンション候補'
	},
	send: {
		id: 'composer.send',
		defaultMessage: '送信'
	}
})

interface ComposerProps {
	placeholder: string
	// 送信に成功したら true を返す。失敗時は入力を残す。
	onSend: (text: string) => Promise<boolean>
	bots?: BotInfo[]
	notice?: string | null
	error?: string | null
}

// 物理キーボードのある環境 (PC) では Enter で送信し、Shift+Enter で改行する。
// スマホの画面キーボードでは Enter は改行にして、送信ボタンで送る (Slack と同じ)。
const hasFinePointer = () =>
	typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches

export default function Composer({ placeholder, onSend, bots = [], notice, error }: ComposerProps) {
	const intl = useIntl()
	const [draft, setDraft] = useState('')
	const [cursor, setCursor] = useState(0)
	const [sending, setSending] = useState(false)
	const [activeIndex, setActiveIndex] = useState(0)
	const [dismissedStart, setDismissedStart] = useState<number | null>(null)
	const textareaRef = useRef<HTMLTextAreaElement | null>(null)
	const pendingCursorRef = useRef<number | null>(null)
	const canSend = draft.trim().length > 0 && !sending

	const activeMention = useMemo(() => {
		if (bots.length === 0) return null
		return findActiveMention(draft, cursor)
	}, [bots.length, draft, cursor])

	const candidates = useMemo(() => {
		if (!activeMention) return []
		return filterMentionBots(bots, activeMention.query)
	}, [activeMention, bots])

	const isDismissed = activeMention !== null && dismissedStart === activeMention.start
	const showPopup = activeMention !== null && candidates.length > 0 && !isDismissed
	const safeActiveIndex = candidates.length > 0 ? Math.min(activeIndex, candidates.length - 1) : 0

	useLayoutEffect(() => {
		if (pendingCursorRef.current === null) return
		const nextPos = pendingCursorRef.current
		pendingCursorRef.current = null
		const el = textareaRef.current
		if (el) {
			el.focus()
			el.setSelectionRange(nextPos, nextPos)
		}
	}, [draft])

	const syncCursor = (el: HTMLTextAreaElement) => {
		const pos = el.selectionStart ?? el.value.length
		setCursor(pos)
		const match = bots.length > 0 ? findActiveMention(el.value, pos) : null
		if (!match || (dismissedStart !== null && match.start !== dismissedStart)) {
			setDismissedStart(null)
		}
	}

	const selectBot = (bot: BotInfo) => {
		if (!activeMention) return
		const { nextText, nextCursor } = applyMentionInsertion(draft, activeMention, bot.name)
		pendingCursorRef.current = nextCursor
		setDraft(nextText)
		setCursor(nextCursor)
		setActiveIndex(0)
		setDismissedStart(null)
	}

	const submit = async () => {
		const text = draft.trim()
		if (!text || sending) return
		setSending(true)
		try {
			if (await onSend(text)) {
				setDraft('')
				setCursor(0)
				setActiveIndex(0)
				setDismissedStart(null)
			}
		} finally {
			setSending(false)
		}
	}

	const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
		const nextVal = e.target.value
		const nextPos = e.target.selectionStart ?? nextVal.length
		setDraft(nextVal)
		setCursor(nextPos)
		setActiveIndex(0)
		const match = bots.length > 0 ? findActiveMention(nextVal, nextPos) : null
		if (!match || (dismissedStart !== null && match.start !== dismissedStart)) {
			setDismissedStart(null)
		}
	}

	const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (showPopup) {
			if (e.nativeEvent.isComposing) return
			switch (e.key) {
				case 'ArrowDown':
					e.preventDefault()
					setActiveIndex((prev) => (prev + 1) % candidates.length)
					return
				case 'ArrowUp':
					e.preventDefault()
					setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length)
					return
				case 'Enter':
					if (e.shiftKey) break
					e.preventDefault()
					selectBot(candidates[safeActiveIndex])
					return
				case 'Tab':
					e.preventDefault()
					selectBot(candidates[safeActiveIndex])
					return
				case 'Escape':
					e.preventDefault()
					if (activeMention) setDismissedStart(activeMention.start)
					return
			}
		}

		if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || !hasFinePointer()) return
		e.preventDefault()
		void submit()
	}

	return (
		<div className="composer">
			{showPopup && (
				<div
					className="mention-popup"
					role="listbox"
					aria-label={intl.formatMessage(messages.mentionSuggestions)}
				>
					{candidates.map((bot, idx) => {
						const active = idx === safeActiveIndex
						return (
							<button
								key={bot.user_id}
								type="button"
								role="option"
								aria-selected={active}
								data-active={active ? 'true' : 'false'}
								className="mention-option nui-pressable"
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => selectBot(bot)}
							>
								<span
									className="status-dot"
									data-online={bot.online ? 'true' : 'false'}
									aria-hidden="true"
								/>
								<span className="mention-option-display">{bot.display_name || bot.name}</span>
								<span className="mention-option-handle">@{bot.name}</span>
								<span className="mention-option-state">
									{intl.formatMessage(bot.online ? commonMessages.online : commonMessages.offline)}
								</span>
							</button>
						)
					})}
				</div>
			)}
			{error ? (
				<div className="composer-error" role="alert">
					{error}
				</div>
			) : notice ? (
				<div className="composer-notice">{notice}</div>
			) : null}
			<div className="composer-row">
				{/* @nuage/ui の TextArea は .nui-field ラッパーに className を付与する */}
				<TextArea
					ref={textareaRef}
					className="composer-input"
					aria-label={placeholder}
					aria-autocomplete={bots.length > 0 ? 'list' : undefined}
					aria-expanded={bots.length > 0 ? showPopup : undefined}
					placeholder={placeholder}
					value={draft}
					maxRows={6}
					enterKeyHint="enter"
					onChange={handleChange}
					onClick={(e) => syncCursor(e.currentTarget)}
					onKeyUp={(e) => syncCursor(e.currentTarget)}
					onSelect={(e) => syncCursor(e.currentTarget)}
					onKeyDown={handleKeyDown}
				/>
				<IconButton
					label={intl.formatMessage(messages.send)}
					variant="filled"
					className="composer-send"
					loading={sending}
					disabled={!canSend}
					icon={<ArrowUp size={18} aria-hidden="true" />}
					onClick={() => void submit()}
				/>
			</div>
		</div>
	)
}
