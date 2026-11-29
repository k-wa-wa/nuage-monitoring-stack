import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react/pure'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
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

describe('MessageRow の長押し操作シート', () => {
	let dom: JSDOM
	let savedGlobals: Partial<Record<'window' | 'document' | 'navigator' | 'HTMLElement' | 'Node' | 'IS_REACT_ACT_ENVIRONMENT', unknown>>

	beforeAll(() => {
		dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
		savedGlobals = {
			window: (globalThis as Record<string, unknown>).window,
			document: (globalThis as Record<string, unknown>).document,
			navigator: (globalThis as Record<string, unknown>).navigator,
			HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
			Node: (globalThis as Record<string, unknown>).Node,
			IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
		}
		Object.assign(globalThis, {
			window: dom.window,
			document: dom.window.document,
			navigator: dom.window.navigator,
			HTMLElement: dom.window.HTMLElement,
			Node: dom.window.Node,
			IS_REACT_ACT_ENVIRONMENT: true
		})
	})

	afterAll(() => {
		for (const [k, v] of Object.entries(savedGlobals)) {
			if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
			else (globalThis as Record<string, unknown>)[k] = v
		}
		dom.window.close()
	})

	afterEach(() => {
		cleanup()
		dom.window.document.body.innerHTML = ''
	})

	function renderInteractiveRow(message: ChatMessage = MESSAGE, threadLink?: string) {
		const container = dom.window.document.createElement('div')
		dom.window.document.body.appendChild(container)
		return render(
			createElement(
				MemoryRouter,
				{ initialEntries: ['/tabs/home/channels/C01GENERAL'] },
				createElement(
					Routes,
					null,
					createElement(Route, {
						path: '/tabs/home/channels/C01GENERAL',
						element: createElement(MessageRow, {
							message,
							currentUserId: 'U01TEST',
							currentUserName: 'Admin',
							channelsById: {},
							threadLink
						})
					}),
					createElement(Route, {
						path: '/tabs/home/channels/C01GENERAL/threads/:ts',
						element: createElement('div', { 'data-testid': 'thread-screen' }, 'スレッド画面')
					})
				)
			),
			{ container, baseElement: dom.window.document.body }
		)
	}

	function waitLongPress(ms = 550) {
		return act(async () => {
			await new Promise((resolve) => setTimeout(resolve, ms))
		})
	}

	function bodyQueries() {
		return within(dom.window.document.body)
	}

	test('タッチ長押しで操作シートが開き、スレッドを開くを押すと遷移する', async () => {
		const msg: ChatMessage = {
			...MESSAGE,
			text: '```sh\nkubectl get pods\n```'
		}
		renderInteractiveRow(msg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!

		fireEvent.pointerDown(article, {
			pointerType: 'touch',
			isPrimary: true,
			button: 0,
			clientX: 100,
			clientY: 100
		})
		await waitLongPress()

		const ui = bodyQueries()
		const dialog = ui.getByRole('dialog')
		expect(dialog.textContent).toContain('メッセージの操作')
		expect(dialog.textContent).toContain('nuage-bot')
		expect(dialog.textContent).toContain('kubectl get pods')
		expect(dialog.textContent).not.toContain('```')

		fireEvent.click(ui.getByRole('button', { name: 'スレッドを開く' }))
		expect(ui.getByTestId('thread-screen').textContent).toBe('スレッド画面')
	})

	test('短いタップ・指の移動・マウス長押し・リンク上では操作シートを開かない', async () => {
		const msg: ChatMessage = {
			...MESSAGE,
			text: '詳細: <https://example.com|リンク>'
		}
		renderInteractiveRow(msg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!
		const ui = bodyQueries()

		// 短いタップ
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		fireEvent.pointerUp(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(ui.queryByRole('dialog')).toBeNull()

		// 10px を超える移動 (スクロール)
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		fireEvent.pointerMove(article, { pointerType: 'touch', isPrimary: true, clientX: 50, clientY: 65 })
		await waitLongPress()
		expect(ui.queryByRole('dialog')).toBeNull()

		// マルチタッチ (2本目の指)
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: false, button: 0, clientX: 80, clientY: 80 })
		await waitLongPress()
		expect(ui.queryByRole('dialog')).toBeNull()

		// マウスでの長押し
		fireEvent.pointerDown(article, { pointerType: 'mouse', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(ui.queryByRole('dialog')).toBeNull()

		// リンク上での長押し
		const link = ui.getByRole('link', { name: 'リンク' })
		fireEvent.pointerDown(link, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(ui.queryByRole('dialog')).toBeNull()
	})

	test('threadLink が無い場合は長押ししても操作シートを開かない', async () => {
		renderInteractiveRow(MESSAGE)
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(bodyQueries().queryByRole('dialog')).toBeNull()
	})

	test('text が空でも blocks に本文があれば操作シートのプレビューに表示する', async () => {
		const blockMsg: ChatMessage = {
			...MESSAGE,
			text: '',
			blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '**アラート** を確認' } }]
		}
		renderInteractiveRow(blockMsg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!
		fireEvent.pointerDown(article, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()

		const dialog = bodyQueries().getByRole('dialog')
		expect(dialog.textContent).toContain('アラート を確認')
		expect(dialog.textContent).not.toContain('**')
	})
})
