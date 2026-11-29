import type { BotInfo } from '../types/chat'

export interface MentionMatch {
	/** `@` 自体の文字位置 */
	start: number
	/** 置換対象の終端位置 (カーソル位置、またはカーソル直後の識別子文字の末尾) */
	end: number
	/** `@` の後ろからカーソルまでに入力された絞り込み文字列 */
	query: string
}

const IDENTIFIER_CHAR_RE = /[a-zA-Z0-9_.-]/
const MENTION_TAIL_CHAR_RE = /[a-zA-Z0-9_-]/
const WHITESPACE_RE = /\s/

/**
 * カーソル位置の直前に有効な `@` メンション入力があるか判定する。
 * バックエンドの `domain.NormalizeBotMentions` と同じく、メールアドレス等の途中
 * (`@` の直前が英数字・アンダースコア・ドット・ハイフン) は対象外とする。
 */
export function findActiveMention(text: string, cursorPos: number): MentionMatch | null {
	const clampedCursor = Math.max(0, Math.min(cursorPos, text.length))
	let atIndex = -1
	for (let i = clampedCursor - 1; i >= 0; i--) {
		const ch = text[i]
		if (ch === '@') {
			atIndex = i
			break
		}
		if (WHITESPACE_RE.test(ch)) {
			return null
		}
	}
	if (atIndex === -1) return null
	if (atIndex > 0 && IDENTIFIER_CHAR_RE.test(text[atIndex - 1])) {
		return null
	}

	const query = text.slice(atIndex + 1, clampedCursor)
	let end = clampedCursor
	while (end < text.length && MENTION_TAIL_CHAR_RE.test(text[end])) {
		end += 1
	}

	return { start: atIndex, end, query }
}

/** キーワードで bot 一覧を name / display_name の大文字小文字無視で絞り込む。 */
export function filterMentionBots(bots: BotInfo[], query: string): BotInfo[] {
	const q = query.trim().toLowerCase()
	if (!q) return bots
	return bots.filter(
		(b) => b.name.toLowerCase().includes(q) || b.display_name.toLowerCase().includes(q)
	)
}

/** テキスト中のメンション範囲を `@<bot.name> ` に置換し、次のカーソル位置を返す。 */
export function applyMentionInsertion(
	text: string,
	range: Pick<MentionMatch, 'start' | 'end'>,
	botName: string
): { nextText: string; nextCursor: number } {
	const inserted = `@${botName} `
	const before = text.slice(0, range.start)
	// 直後がすでに半角スペースなら重複してスペースを入れない
	const afterRaw = text.slice(range.end)
	const after = afterRaw.startsWith(' ') ? afterRaw.slice(1) : afterRaw
	const nextText = `${before}${inserted}${after}`
	return {
		nextText,
		nextCursor: before.length + inserted.length
	}
}
