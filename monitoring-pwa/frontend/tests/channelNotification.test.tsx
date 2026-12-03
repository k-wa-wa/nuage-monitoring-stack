import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { useEffect } from 'react'
import type { Channel } from '../src/types/chat'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
const g = globalThis as unknown as Record<string, unknown>
const savedGlobals = new Map<string, PropertyDescriptor | undefined>()
for (const key of [
	'window',
	'document',
	'navigator',
	'HTMLElement',
	'Node',
	'Event',
	'KeyboardEvent',
	'MouseEvent',
	'getComputedStyle'
] as const) {
	savedGlobals.set(key, Object.getOwnPropertyDescriptor(g, key))
	Object.defineProperty(g, key, { value: dom.window[key], configurable: true, writable: true })
}

// React DOM は最初の読み込み時に入力イベントの対応状況を判定する。
const { act, cleanup, fireEvent, render, waitFor } = await import('@testing-library/react')
const { default: ChannelDetailsModal } = await import('../src/components/ChannelDetailsModal')
const { I18nProvider } = await import('../src/i18n/I18nProvider')
const { ChatProvider } = await import('../src/state/ChatContext')
const { useChatActions, useChatState } = await import('../src/state/chatStore')

afterAll(() => {
	for (const [key, descriptor] of savedGlobals) {
		if (descriptor) Object.defineProperty(g, key, descriptor)
		else delete g[key]
	}
	dom.window.close()
})

const sampleChannel: Channel = {
	id: 'C03KEEL',
	name: 'keel',
	is_channel: true,
	is_im: false,
	topic: 'Keel 更新通知',
	purpose: 'Keel コンテナイメージ自動更新イベント',
	created_at: '2026-11-29T00:00:00Z',
	unread_count: 0,
	notification_mode: 'normal'
}

afterEach(() => {
	cleanup()
	document.body.innerHTML = ''
})

describe('ChannelDetailsModal と ChatContext チャンネル通知設定', () => {
	test('詳細ビューから通知設定へ進み、3つの選択肢の切り替えと詳細へ戻ることができる', () => {
		const selected: string[] = []
		let view: 'details' | 'notifications' = 'details'
		const { rerender, getByRole, getByText } = render(
			<I18nProvider locale="ja">
				<ChannelDetailsModal
					open
					view={view}
					canGoBackToDetails
					channel={sampleChannel}
					title="# keel"
					subtitle="Keel 更新通知"
					mode="normal"
					savingMode={null}
					onClose={() => {}}
					onOpenNotifications={() => {
						view = 'notifications'
					}}
					onBackToDetails={() => {
						view = 'details'
					}}
					onSelectMode={(m) => selected.push(m)}
				/>
			</I18nProvider>
		)

		expect(getByText('# keel')).toBeTruthy()
		expect(getByText('通知')).toBeTruthy()
		expect(getByText('通常')).toBeTruthy()

		fireEvent.click(getByText('通知').closest('button')!)
		expect(view).toBe('notifications')

		rerender(
			<I18nProvider locale="ja">
				<ChannelDetailsModal
					open
					view="notifications"
					canGoBackToDetails
					channel={sampleChannel}
					title="# keel"
					subtitle="Keel 更新通知"
					mode="normal"
					savingMode={null}
					onClose={() => {}}
					onOpenNotifications={() => {}}
					onBackToDetails={() => {
						view = 'details'
					}}
					onSelectMode={(m) => selected.push(m)}
				/>
			</I18nProvider>
		)

		expect(getByText('# keel の通知')).toBeTruthy()
		expect(getByText('現在: 通常')).toBeTruthy()
		const silentRadio = getByRole('radio', { name: /無音/ }) as HTMLInputElement
		const offRadio = getByRole('radio', { name: /オフ/ }) as HTMLInputElement
		expect(silentRadio.checked).toBe(false)
		fireEvent.click(silentRadio)
		fireEvent.click(offRadio)
		expect(selected).toEqual(['silent', 'off'])

		fireEvent.click(getByRole('button', { name: 'チャンネル詳細に戻る' }))
		expect(view).toBe('details')
	})

	test('ChatContext の updateChannelNotificationMode が PUT を行いチャンネル一覧の状態を更新する', async () => {
		const originalFetch = globalThis.fetch
		const originalES = g.EventSource
		g.EventSource = class {
			addEventListener() {}
			close() {}
		}

		const calls: Array<{ url: string; method?: string; body?: string }> = []
		let nextStatus = 200
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input)
			calls.push({ url, method: init?.method, body: typeof init?.body === 'string' ? init.body : undefined })
			if (url.endsWith('/api/bootstrap')) {
				return new Response(
					JSON.stringify({
						user: { id: 'U01', name: 'alice', display_name: 'Alice' },
						bots: [],
						channels: [sampleChannel]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				)
			}
			if (url.endsWith('/api/channels/C03KEEL/notification')) {
				if (nextStatus !== 200) {
					return new Response(JSON.stringify({ message: 'failed' }), { status: nextStatus })
				}
				const parsed = JSON.parse(String(init?.body || '{}')) as { mode: string }
				return new Response(JSON.stringify({ channel_id: 'C03KEEL', mode: parsed.mode }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' }
				})
			}
			return new Response('{}', { status: 200 })
		}) as typeof fetch

		try {
			let updateFn: ((id: string, mode: 'normal' | 'silent' | 'off') => Promise<{ ok: boolean; error?: unknown }>) | null =
				null
			let currentMode: string | undefined

			function Probe() {
				const actions = useChatActions()
				const ch = useChatState((s) => s.channels.find((c) => c.id === 'C03KEEL'))
				currentMode = ch?.notification_mode ?? 'normal'
				useEffect(() => {
					updateFn = actions.updateChannelNotificationMode
				}, [actions])
				return null
			}

			render(
				<ChatProvider>
					<Probe />
				</ChatProvider>
			)

			await waitFor(() => {
				expect(currentMode).toBe('normal')
				expect(updateFn).not.toBeNull()
			})

			let res = await act(async () => updateFn!('C03KEEL', 'silent'))
			expect(res.ok).toBe(true)
			expect(currentMode).toBe('silent')
			expect(calls.some((c) => c.url.endsWith('/api/channels/C03KEEL/notification') && c.method === 'PUT')).toBe(true)

			nextStatus = 500
			res = await act(async () => updateFn!('C03KEEL', 'off'))
			expect(res.ok).toBe(false)
			expect(currentMode).toBe('silent')
		} finally {
			globalThis.fetch = originalFetch
			g.EventSource = originalES
		}
	})
})
