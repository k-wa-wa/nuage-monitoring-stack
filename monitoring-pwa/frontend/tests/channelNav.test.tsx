import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ChannelNav from '../src/components/ChannelNav'
import { I18nProvider } from '../src/i18n/I18nProvider'
import type { BotInfo, Channel } from '../src/types/chat'

const BOTS: BotInfo[] = [
	{ id: 'B01BOT', user_id: 'U01BOT', name: 'nuage-bot', display_name: 'nuage-bot', online: true },
	{ id: 'B02ECHOBOT', user_id: 'U02ECHOBOT', name: 'echo-bot', display_name: 'Echo Bot', online: false }
]

function renderNav(props: Partial<Parameters<typeof ChannelNav>[0]>) {
	return renderToStaticMarkup(
		createElement(
			I18nProvider,
			{ locale: 'ja' },
			createElement(
				MemoryRouter,
				null,
				createElement(ChannelNav, {
					channels: [],
					bots: BOTS,
					channelsLoading: false,
					query: '',
					onQueryChange: () => {},
					searchResults: null,
					searching: false,
					searchError: null,
					channelLinkFor: (id) => `/tabs/home/channels/${id}`,
					threadLinkFor: (cid, ts) => `/tabs/home/channels/${cid}/threads/${ts}`,
					...props
				})
			)
		)
	)
}

describe('ChannelNav のローディング・空表示・マルチbot DM', () => {
	test('channelsLoading 中は「チャンネルはまだない」「DM はまだない」を出さずローディング表示になる', () => {
		const html = renderNav({ channels: [], channelsLoading: true })
		expect(html).not.toContain('チャンネルはまだない')
		expect(html).not.toContain('DM はまだない')
		expect(html).toContain('nui-spinner')
		expect(html).toContain('nui-skeleton')
	})

	test('channelsLoading 完了後で bot 0 件のときはダイレクトメッセージ欄を出さない', () => {
		const html = renderNav({ channels: [], bots: [], channelsLoading: false })
		expect(html).toContain('チャンネルはまだない')
		expect(html).not.toContain('ダイレクトメッセージ')
		expect(html).not.toContain('DM はまだない')
		expect(html).not.toContain('読み込み中…')
	})

	test('各 bot ごとの DM と個別のオンライン/オフライン状態を表示する', () => {
		const channels: Channel[] = [
			{
				id: 'D01ALICE-U01BOT',
				name: 'dm-alice-nuage-bot',
				is_channel: false,
				is_im: true,
				dm_user_id: 'U01ALICE',
				dm_bot_user_id: 'U01BOT',
				created_at: '2026-11-29T00:00:00Z',
				unread_count: 0
			},
			{
				id: 'D01ALICE-U02ECHOBOT',
				name: 'dm-alice-echo-bot',
				is_channel: false,
				is_im: true,
				dm_user_id: 'U01ALICE',
				dm_bot_user_id: 'U02ECHOBOT',
				created_at: '2026-11-29T00:00:00Z',
				unread_count: 1
			}
		]
		const html = renderNav({ channels, bots: BOTS, channelsLoading: false })
		expect(html).toContain('ダイレクトメッセージ')
		expect(html).toContain('nuage-bot')
		expect(html).toContain('Echo Bot')
		expect(html).toContain('オンライン')
		expect(html).toContain('オフライン')
		expect(html).toContain('data-online="true"')
		expect(html).toContain('data-online="false"')
	})

	test('検索入力直後 (デバウンス中の結果待ち) でも検索中ローディングが出る', () => {
		const html = renderNav({
			query: 'alert',
			searching: true,
			searchResults: null
		})
		expect(html).toContain('検索結果')
		expect(html).toContain('nui-spinner')
		expect(html).toContain('nui-skeleton')
		expect(html).not.toContain('見つからなかった')
	})

	test('withAppLinks 有効時はアラート・通知・設定のリンクを分離して表示する', () => {
		const html = renderNav({
			channels: [],
			bots: BOTS,
			channelsLoading: false,
			withAppLinks: true,
			firingCount: 3
		})
		expect(html).toContain('/tabs/alerts')
		expect(html).toContain('/tabs/notifications')
		expect(html).toContain('/tabs/settings')
		expect(html).not.toContain('/tabs/activity')
		expect(html).toContain('アラート')
		expect(html).toContain('通知')
		expect(html).toContain('設定')
		expect(html).toContain('3')
	})

	test('通知設定が silent または off のチャンネルに状態アイコンを表示する', () => {
		const channels: Channel[] = [
			{
				id: 'C01ALERTMGR',
				name: 'alertmanager',
				is_channel: true,
				is_im: false,
				created_at: '2026-11-29T00:00:00Z',
				unread_count: 0,
				notification_mode: 'normal'
			},
			{
				id: 'C03KEEL',
				name: 'keel',
				is_channel: true,
				is_im: false,
				created_at: '2026-11-29T00:00:00Z',
				unread_count: 0,
				notification_mode: 'silent'
			},
			{
				id: 'C02ARGOCD',
				name: 'argocd',
				is_channel: true,
				is_im: false,
				created_at: '2026-11-29T00:00:00Z',
				unread_count: 0,
				notification_mode: 'off'
			}
		]
		const html = renderNav({ channels, bots: BOTS, channelsLoading: false })
		expect(html).toContain('data-mode="silent"')
		expect(html).toContain('data-mode="off"')
		expect(html).not.toContain('data-mode="normal"')
	})
})
