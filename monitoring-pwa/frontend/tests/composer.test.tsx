import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import type { BotInfo } from '../src/types/chat'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
const savedGlobals: Partial<Record<'window' | 'document' | 'navigator' | 'HTMLElement' | 'Node', unknown>> = {
	window: (globalThis as Record<string, unknown>).window,
	document: (globalThis as Record<string, unknown>).document,
	navigator: (globalThis as Record<string, unknown>).navigator,
	HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
	Node: (globalThis as Record<string, unknown>).Node
}

Object.assign(globalThis, {
	window: dom.window,
	document: dom.window.document,
	navigator: dom.window.navigator,
	HTMLElement: dom.window.HTMLElement,
	Node: dom.window.Node
})

dom.window.matchMedia = ((query: string) => ({
	matches: query === '(pointer: fine)',
	media: query,
	onchange: null,
	addListener: () => {},
	removeListener: () => {},
	addEventListener: () => {},
	removeEventListener: () => {},
	dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

// screen は @testing-library/dom の初回読み込み時の document.body に固定される。
// 他のテストファイルが先に別の JSDOM で読み込むと、ここで描画した要素を探せない。
// そのため render() が返す、描画時の document.body に結び付いたクエリを使う。
const { act, cleanup, fireEvent, render } = await import('@testing-library/react')
const { I18nProvider } = await import('../src/i18n/I18nProvider')
const { default: Composer } = await import('../src/components/Composer')

afterAll(() => {
	for (const [k, v] of Object.entries(savedGlobals)) {
		if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
		else (globalThis as Record<string, unknown>)[k] = v
	}
	dom.window.close()
})

afterEach(cleanup)

const TEST_BOTS: BotInfo[] = [
	{ id: 'B01BOT', user_id: 'U01BOT', name: 'nuage-bot', display_name: 'nuage-bot', online: true },
	{ id: 'B02ECHO', user_id: 'U02ECHO', name: 'echo-bot', display_name: 'Echo Bot', online: false }
]

describe('Composer @メンション補完', () => {
	test('@ 入力で候補ポップアップを表示し、絞り込み・上下キー・Enter 確定・誤送信防止ができる', async () => {
		const sent: string[] = []
		const view = render(
			createElement(
				I18nProvider,
				{ locale: 'ja' },
				createElement(Composer, {
					placeholder: 'メッセージ',
					bots: TEST_BOTS,
					onSend: async (text) => {
						sent.push(text)
						return true
					}
				})
			)
		)

		const input = view.getByPlaceholderText('メッセージ') as HTMLTextAreaElement
		await act(async () => {
			fireEvent.change(input, { target: { value: 'hello @', selectionStart: 7 } })
		})

		const listbox = view.getByRole('listbox', { name: 'メンション候補' })
		expect(listbox).toBeTruthy()
		const options = view.getAllByRole('option')
		expect(options).toHaveLength(2)
		expect(options[0].getAttribute('aria-selected')).toBe('true')
		expect(options[0].textContent).toContain('オンライン')
		expect(options[1].textContent).toContain('オフライン')

		// ArrowDown で次の候補 (Echo Bot) へ移動し、Enter で確定する (送信はされない)
		await act(async () => {
			fireEvent.keyDown(input, { key: 'ArrowDown' })
		})
		expect(view.getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true')

		await act(async () => {
			fireEvent.keyDown(input, { key: 'Enter' })
		})
		expect(input.value).toBe('hello @echo-bot ')
		expect(sent).toEqual([])
		expect(view.queryByRole('listbox')).toBeNull()

		// ポップアップが閉じた状態で Enter を押すと送信される
		await act(async () => {
			fireEvent.keyDown(input, { key: 'Enter' })
		})
		expect(sent).toEqual(['hello @echo-bot'])
	})

	test('キーワード絞り込み・Tab 確定・Esc 閉じ・クリック確定が動作する', async () => {
		const view = render(
			createElement(
				I18nProvider,
				{ locale: 'ja' },
				createElement(Composer, {
					placeholder: 'スレッドに返信',
					bots: TEST_BOTS,
					onSend: async () => true
				})
			)
		)

		const input = view.getByPlaceholderText('スレッドに返信') as HTMLTextAreaElement
		await act(async () => {
			fireEvent.change(input, { target: { value: '@EC', selectionStart: 3 } })
		})
		expect(view.getAllByRole('option')).toHaveLength(1)
		expect(view.getByRole('option').textContent).toContain('Echo Bot')

		// Esc で閉じる
		await act(async () => {
			fireEvent.keyDown(input, { key: 'Escape' })
		})
		expect(view.queryByRole('listbox')).toBeNull()

		// 別の @ 入力で再度開き、Tab で確定する
		await act(async () => {
			fireEvent.change(input, { target: { value: '@ec @nua', selectionStart: 8 } })
		})
		expect(view.getAllByRole('option')).toHaveLength(1)
		await act(async () => {
			fireEvent.keyDown(input, { key: 'Tab' })
		})
		expect(input.value).toBe('@ec @nuage-bot ')

		// クリックでも確定できる
		await act(async () => {
			fireEvent.change(input, { target: { value: '@', selectionStart: 1 } })
		})
		await act(async () => {
			fireEvent.click(view.getAllByRole('option')[1])
		})
		expect(input.value).toBe('@echo-bot ')
	})
})
