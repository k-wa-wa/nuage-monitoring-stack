import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { act, createElement } from 'react'
import type { Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import MessageRow from '../src/components/MessageRow'
import { I18nProvider } from '../src/i18n/I18nProvider'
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
			I18nProvider,
			{ locale: 'ja' },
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
	)
}

describe('MessageRow のリアクション', () => {
	test('絵文字と人数を並べ、表にない名前は :name: のまま出す', () => {
		const message = {
			...MESSAGE,
			reactions: [
				{ name: 'eyes', users: ['U03CHATBOT'], count: 1 },
				{ name: '+1', users: ['U01BOT', 'U02ECHOBOT'], count: 2 },
				{ name: 'party_parrot', users: ['U01BOT'], count: 1 }
			]
		}
		const html = renderToStaticMarkup(
			createElement(
				MemoryRouter,
				null,
				createElement(MessageRow, { message, currentUserId: 'U01TEST', currentUserName: 'Admin' })
			)
		)
		const doc = new JSDOM(html).window.document
		const items = [...doc.querySelectorAll('.msg-reactions .msg-reaction')]
		expect(items.map((li) => li.textContent)).toEqual(['👀1', '👍2', ':party_parrot:1'])
		expect(items.map((li) => li.getAttribute('title'))).toEqual([':eyes:', ':+1:', ':party_parrot:'])
		expect(doc.querySelector('.msg-reactions button')).toBeNull()
	})

	test('リアクションが無ければ何も出さない', () => {
		expect(renderRow()).not.toContain('msg-reactions')
		const html = renderToStaticMarkup(
			createElement(
				MemoryRouter,
				null,
				createElement(MessageRow, { message: { ...MESSAGE, reactions: [] }, currentUserId: 'U01TEST', currentUserName: 'Admin' })
			)
		)
		expect(html).not.toContain('msg-reactions')
	})
})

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
				I18nProvider,
				{ locale: 'ja' },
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
		)
		expect(html).toContain('3 件の返信')
		expect(html).toContain('aria-label="スレッドを開く"')
	})
})

describe('MessageRow の長押し操作シート', () => {
	let dom: JSDOM
	let root: Root | null = null
	let createRootFn: typeof import('react-dom/client').createRoot
	let savedGlobals: Partial<Record<'window' | 'document' | 'navigator' | 'HTMLElement' | 'Node' | 'IS_REACT_ACT_ENVIRONMENT', unknown>>

	beforeAll(async () => {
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
		;({ createRoot: createRootFn } = await import('react-dom/client'))
	})

	afterAll(() => {
		for (const [k, v] of Object.entries(savedGlobals)) {
			if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
			else (globalThis as Record<string, unknown>)[k] = v
		}
		dom.window.close()
	})

	afterEach(() => {
		if (root) {
			const current = root
			root = null
			act(() => {
				current.unmount()
			})
		}
		dom.window.document.body.innerHTML = ''
	})

	function renderInteractiveRow(message: ChatMessage = MESSAGE, threadLink?: string) {
		const container = dom.window.document.createElement('div')
		dom.window.document.body.appendChild(container)
		root = createRootFn(container)
		act(() => {
			root!.render(
				createElement(
					I18nProvider,
					{ locale: 'ja' },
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
					)
				)
			)
		})
	}

	function dispatchPointer(
		target: Element,
		type: 'pointerdown' | 'pointermove' | 'pointerup',
		init: { pointerType: string; isPrimary: boolean; button?: number; clientX?: number; clientY?: number }
	) {
		const ev = new dom.window.Event(type, { bubbles: true, cancelable: true })
		Object.assign(ev, init)
		act(() => {
			target.dispatchEvent(ev)
		})
	}

	function waitLongPress(ms = 550) {
		return act(async () => {
			await new Promise((resolve) => setTimeout(resolve, ms))
		})
	}

	function findDialog(): HTMLElement | null {
		return dom.window.document.body.querySelector('[role="dialog"]')
	}

	function findButtonByText(rootEl: ParentNode, label: string): HTMLButtonElement | undefined {
		return Array.from(rootEl.querySelectorAll('button')).find((b) => b.textContent?.includes(label))
	}

	test('タッチ長押しで操作シートが開き、スレッドを開くを押すと遷移する', async () => {
		const msg: ChatMessage = {
			...MESSAGE,
			text: '```sh\nkubectl get pods\n```'
		}
		renderInteractiveRow(msg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!

		dispatchPointer(article, 'pointerdown', {
			pointerType: 'touch',
			isPrimary: true,
			button: 0,
			clientX: 100,
			clientY: 100
		})
		await waitLongPress()

		const dialog = findDialog()
		expect(dialog).not.toBeNull()
		expect(dialog!.textContent).toContain('メッセージの操作')
		expect(dialog!.textContent).toContain('nuage-bot')
		expect(dialog!.textContent).toContain('kubectl get pods')
		expect(dialog!.textContent).not.toContain('```')

		const openBtn = findButtonByText(dialog!, 'スレッドを開く')
		expect(openBtn).toBeDefined()
		act(() => {
			openBtn!.click()
		})
		expect(dom.window.document.body.querySelector('[data-testid="thread-screen"]')?.textContent).toBe('スレッド画面')
	})

	test('短いタップ・指の移動・マウス長押し・リンク上では操作シートを開かない', async () => {
		const msg: ChatMessage = {
			...MESSAGE,
			text: '詳細: <https://example.com|リンク>'
		}
		renderInteractiveRow(msg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!

		// 短いタップ
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		dispatchPointer(article, 'pointerup', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(findDialog()).toBeNull()

		// 10px を超える移動 (スクロール)
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		dispatchPointer(article, 'pointermove', { pointerType: 'touch', isPrimary: true, clientX: 50, clientY: 65 })
		await waitLongPress()
		expect(findDialog()).toBeNull()

		// マルチタッチ (2本目の指)
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: false, button: 0, clientX: 80, clientY: 80 })
		await waitLongPress()
		expect(findDialog()).toBeNull()

		// マウスでの長押し
		dispatchPointer(article, 'pointerdown', { pointerType: 'mouse', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(findDialog()).toBeNull()

		// リンク上での長押し
		const link = Array.from(article.querySelectorAll('a')).find((a) => a.textContent === 'リンク')!
		expect(link).toBeDefined()
		dispatchPointer(link, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(findDialog()).toBeNull()
	})

	test('threadLink が無い場合は長押ししても操作シートを開かない', async () => {
		renderInteractiveRow(MESSAGE)
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()
		expect(findDialog()).toBeNull()
	})

	test('text が空でも blocks に本文があれば操作シートのプレビューに表示する', async () => {
		const blockMsg: ChatMessage = {
			...MESSAGE,
			text: '',
			blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '**アラート** を確認' } }]
		}
		renderInteractiveRow(blockMsg, '/tabs/home/channels/C01GENERAL/threads/1700000079.000100')
		const article = dom.window.document.getElementById('chat-msg-1700000079.000100')!
		dispatchPointer(article, 'pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 })
		await waitLongPress()

		const dialog = findDialog()
		expect(dialog).not.toBeNull()
		expect(dialog!.textContent).toContain('アラート を確認')
		expect(dialog!.textContent).not.toContain('**')
	})
})
