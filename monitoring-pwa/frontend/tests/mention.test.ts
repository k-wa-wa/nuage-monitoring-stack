import { describe, expect, test } from 'bun:test'
import { applyMentionInsertion, filterMentionBots, findActiveMention } from '../src/utils/mention'
import type { BotInfo } from '../src/types/chat'

const BOTS: BotInfo[] = [
	{ id: 'B01BOT', user_id: 'U01BOT', name: 'nuage-bot', display_name: 'nuage-bot', online: true },
	{ id: 'B02ECHO', user_id: 'U02ECHO', name: 'echo-bot', display_name: 'Echo Bot', online: false }
]

describe('mention utilities', () => {
	test('行頭・空白・句読点直後の @ を検知し、メールアドレス途中は検知しない', () => {
		expect(findActiveMention('@', 1)).toEqual({ start: 0, end: 1, query: '' })
		expect(findActiveMention('@nua', 4)).toEqual({ start: 0, end: 4, query: 'nua' })
		expect(findActiveMention('確認して @ec', 8)).toEqual({ start: 5, end: 8, query: 'ec' })
		expect(findActiveMention('確認、@ec', 6)).toEqual({ start: 3, end: 6, query: 'ec' })
		expect(findActiveMention('(@echo', 6)).toEqual({ start: 1, end: 6, query: 'echo' })
		// メールアドレス等の識別子直後は対象外
		expect(findActiveMention('user@nua', 8)).toBeNull()
		expect(findActiveMention('a.b@echo', 8)).toBeNull()
		// 空白を挟むと補完を終了する
		expect(findActiveMention('@nuage-bot hello', 16)).toBeNull()
	})

	test('カーソル途中の編集時は後続の識別子末尾までを置換範囲にする', () => {
		expect(findActiveMention('hi @ec-old test', 6)).toEqual({ start: 3, end: 10, query: 'ec' })
	})

	test('name / display_name を大文字小文字区別なく絞り込む', () => {
		expect(filterMentionBots(BOTS, '')).toHaveLength(2)
		expect(filterMentionBots(BOTS, 'ECHO')).toEqual([BOTS[1]])
		expect(filterMentionBots(BOTS, 'bot')).toHaveLength(2)
		expect(filterMentionBots(BOTS, 'nuage')).toEqual([BOTS[0]])
		expect(filterMentionBots(BOTS, 'missing')).toEqual([])
	})

	test('@<bot.name> と末尾スペースを挿入してカーソル位置を返す', () => {
		const res = applyMentionInsertion('確認 @ec よろしく', { start: 3, end: 6 }, 'echo-bot')
		expect(res).toEqual({ nextText: '確認 @echo-bot よろしく', nextCursor: 13 })

		const atStart = applyMentionInsertion('@n', { start: 0, end: 2 }, 'nuage-bot')
		expect(atStart).toEqual({ nextText: '@nuage-bot ', nextCursor: 11 })
	})
})
