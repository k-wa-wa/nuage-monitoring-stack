import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import MessageRow from '../src/components/MessageRow'
import type { ChatMessage } from '../src/types/chat'

const MESSAGE: ChatMessage = {
	channel_id: 'C01GENERAL',
	ts: '1700000079.000100',
	bot_id: 'B01BOT',
	username: 'nuage-bot',
	text: 'スレッドを開くテスト',
	created_at: '2026-11-29T00:00:00Z',
	updated_at: '2026-11-29T00:00:00Z'
}

function renderRow(threadLink?: string) {
	return renderToStaticMarkup(
		createElement(
			MemoryRouter,
			null,
			createElement(MessageRow, {
				message: MESSAGE,
				currentUserId: 'U01TEST',
				currentUserName: 'Admin',
				channelsById: {},
				threadLink
			})
		)
	)
}

describe('MessageRow のスレッド操作', () => {
	test('スレッドへのリンクがあるときは右上の操作から開ける', () => {
		const html = renderRow('/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		expect(html).toContain('has-actions')
		expect(html).toContain('msg-actions')
		expect(html).toContain('aria-label="スレッドを開く"')
		expect(html).toContain('href="/tabs/home/channels/C01GENERAL/threads/1700000079.000100"')
	})

	test('スレッド画面の親メッセージなど、リンクを渡さない場合は操作を出さない', () => {
		const html = renderRow()
		expect(html).not.toContain('has-actions')
		expect(html).not.toContain('msg-actions')
		expect(html).not.toContain('aria-label="スレッドを開く"')
	})

	test('返信があるメッセージは、これまでどおり件数のリンクも出す', () => {
		const message = { ...MESSAGE, reply_count: 3 }
		const html = renderToStaticMarkup(
			createElement(
				MemoryRouter,
				null,
				createElement(MessageRow, {
					message,
					currentUserId: 'U01TEST',
					currentUserName: 'Admin',
					channelsById: {},
					threadLink: '/tabs/home/channels/C01GENERAL/threads/1700000079.000100'
				})
			)
		)
		expect(html).toContain('3 件の返信')
		expect(html).toContain('aria-label="スレッドを開く"')
	})
})
