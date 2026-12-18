import { expect, test, type Locator, type Page } from '@playwright/test'

// テスト用 240x220 SVG (外部通信を避けつつ、遅延読込で高さが伸びる状況を再現する)
const MOCK_SVG = Buffer.from(
	'<svg xmlns="http://www.w3.org/2000/svg" width="240" height="220" viewBox="0 0 240 220"><rect width="240" height="220" fill="#2c2a26"/><circle cx="120" cy="110" r="60" fill="#e07a5f"/></svg>',
	'utf-8'
)

async function setupRoutes(page: Page) {
	await page.route('https://mock-assets.local/**', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 120))
		await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: MOCK_SVG })
	})
}

// 画面の移り変わりの動き (Web Animations) が終わるまで待つ (スピナー等の無限ループは除く)
async function settle(page: Page) {
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
			.every((a) => a.playState !== 'running')
	)
	await page.waitForTimeout(50)
}

async function login(page: Page) {
	await page.goto('/')
	const input = page.locator('#passphrase-input')
	await expect(input).toBeVisible()
	await input.fill('nuage-preview')
	await page.getByRole('button', { name: 'ログイン' }).click()
	await expect(page.locator('.nui-tabbar')).toBeVisible()
}

function channelItem(page: Page, name: string): Locator {
	return page.locator('.channel-item').filter({ hasText: name }).filter({ visible: true }).first()
}

function chatScroller(page: Page): Locator {
	return page.locator('.chat-page .nui-page-body').filter({ visible: true }).last()
}

function backButton(page: Page): Locator {
	return page.locator('.nui-back-button').filter({ visible: true }).last()
}

async function scrollMetrics(scroller: Locator) {
	return scroller.evaluate((el) => ({
		top: el.scrollTop,
		distanceToBottom: el.scrollHeight - el.scrollTop - el.clientHeight
	}))
}

async function scrollTo(scroller: Locator, top: number) {
	await scroller.evaluate((el, y) => {
		el.scrollTop = y
		el.dispatchEvent(new Event('scroll'))
	}, top)
}

// 通常のフィクスチャは短いので、このテストだけ各一覧をスクロールできる件数にする。
async function setupLongLists(page: Page) {
	await page.route('**/api/bootstrap', async (route) => {
		const response = await route.fetch()
		if (response.status() === 401) return route.fulfill({ response })
		const data = await response.json()
		for (let i = 0; i < 30; i++) {
			data.channels.push({ ...data.channels[0], id: `C_TEST_${i}`, name: `test-${i}` })
		}
		await route.fulfill({ response, json: data })
	})
	await page.route(/\/api\/(alerts\?filter=all|notifications\?)/, async (route) => {
		const response = await route.fetch()
		const data = await response.json()
		const item = data.items[0]
		for (let i = 0; i < 30; i++) {
			data.items.push({ ...item, message: { ...item.message, ts: `${1700010000 + i}.000100` } })
		}
		await route.fulfill({ response, json: data })
	})
}

async function openGeneral(page: Page) {
	await channelItem(page, 'general').click()
	await expect(page.locator('#chat-msg-1700000080\\.000100')).toBeVisible()
	await settle(page)
}

function sseMessage(ts: string, text: string) {
	return {
		event: 'message_created',
		data: {
			channel_id: 'C01GENERAL',
			payload: {
				channel_id: 'C01GENERAL',
				ts,
				bot_id: 'B01BOT',
				username: 'nuage-bot',
				text,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString()
			}
		}
	}
}

test.describe('Nuage Notify (@nuage/ui) スマホ E2E', () => {
	test.use({ locale: 'ja-JP' })

	test.beforeEach(async ({ page }) => {
		await setupRoutes(page)
	})

	test('viewport・ステータスバー・書体の設定と、入力欄が 16px 以上であること', async ({ page }) => {
		await page.goto('/')
		const viewport = await page.locator('meta[name="viewport"]').getAttribute('content')
		expect(viewport).toContain('maximum-scale=1')
		expect(viewport).toContain('user-scalable=no')
		expect(viewport).toContain('viewport-fit=cover')
		// black-translucent だと iOS のホーム画面 PWA で画面の下に描けない帯が残る (iPhone 実機で確認)
		expect(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute('content')).toBe('black')

		const fontSize = (loc: Locator) => loc.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
		expect(await fontSize(page.locator('#passphrase-input'))).toBeGreaterThanOrEqual(16)
		// Nuage UI 規約の書体 (IBM Plex) と、ダーク専用の背景
		const body = await page.evaluate(() => ({
			font: getComputedStyle(document.body).fontFamily,
			bg: getComputedStyle(document.body).backgroundColor
		}))
		expect(body.font).toContain('IBM Plex Sans')
		expect(body.bg).toBe('rgb(25, 24, 22)')

		await page.locator('#passphrase-input').fill('nuage-preview')
		await page.getByRole('button', { name: 'ログイン' }).click()
		await expect(page.locator('.nui-tabbar')).toBeVisible()
		// タイトルの下に bot のオンライン状態は出さない
		await expect(page.locator('.nui-toolbar-title-sub').filter({ visible: true })).toHaveCount(0)
		expect(await fontSize(page.locator('.nui-search-input').filter({ visible: true }))).toBeGreaterThanOrEqual(16)

		await openGeneral(page)
		expect(await fontSize(page.locator('.composer-input textarea').filter({ visible: true }))).toBeGreaterThanOrEqual(16)
		// 本文は規約の 14px
		expect(await fontSize(page.locator('#chat-msg-1700000080\\.000100 .msg-body'))).toBe(14)
	})

	test('タブが 4 つあり、未読と発生中のアラートの数がバッジに出て、開いたチャンネルは既読になる', async ({ page }) => {
		await login(page)
		await expect(page.locator('.nui-tabbar-item')).toHaveCount(4)
		await expect(page.locator('.nui-tabbar-item[data-tab="home"] .nui-badge')).toHaveText('2')
		await expect(page.locator('.nui-tabbar-item[data-tab="alerts"] .nui-badge')).toHaveText('1')

		await openGeneral(page)
		await backButton(page).click()
		await settle(page)
		await expect(page.locator('.nui-tabbar-item[data-tab="home"] .nui-badge')).toHaveCount(0)
	})

	test('ホーム・アラート・通知の一覧で上下のバーが連動し、設定に戻ると表示が復帰する', async ({ page }) => {
		await setupLongLists(page)
		await login(page)
		const toolbar = page.locator('.nui-toolbar:visible')
		const tabbar = page.locator('.nui-tabbar')
		const body = page.locator('.nui-page-body:visible')
		for (const tab of ['home', 'alerts', 'notifications']) {
			if (tab !== 'home') await page.locator(`[data-tab="${tab}"]`).click()
			await expect(body.locator(tab === 'home' ? '.channel-item' : '.feed-item').nth(29)).toBeVisible()
			await scrollTo(body, 320)
			await expect(toolbar).not.toBeInViewport()
			await expect(tabbar).not.toBeInViewport()
			// 先頭まで戻らなくても上スクロールで再表示される。
			await scrollTo(body, 240)
			await expect(toolbar).toBeInViewport()
			await expect(tabbar).toBeInViewport()
		}

		await page.locator('[data-tab="settings"]').click()
		await page.locator('[data-tab="notifications"]').click()
		await scrollTo(body, 420)
		await expect(tabbar).not.toBeInViewport()
		await page.goBack()
		await expect(page).toHaveURL(/\/tabs\/settings$/)
		await scrollTo(body, 240)
		expect((await scrollMetrics(body)).top).toBeGreaterThan(100)
		await settle(page)
		await expect(toolbar).toBeInViewport()
		await expect(tabbar).toBeInViewport()
	})

	for (const tab of ['home', 'alerts', 'notifications']) {
		test(`末尾スラッシュ付きの /tabs/${tab}/ を直接開いても上下のバーが連動する`, async ({ page }) => {
			await setupLongLists(page)
			await login(page)
			await page.goto(`/tabs/${tab}/`)
			const body = page.locator('.nui-page-body:visible')
			const toolbar = page.locator('.nui-toolbar:visible')
			const tabbar = page.locator('.nui-tabbar')
			await expect(tabbar.locator(`[data-tab="${tab}"]`)).toHaveAttribute('aria-current', 'page')
			await expect(body.locator(tab === 'home' ? '.channel-item' : '.feed-item').nth(29)).toBeVisible()
			await scrollTo(body, 400)
			await expect(toolbar).not.toBeInViewport()
			await expect(tabbar).not.toBeInViewport()
			await scrollTo(body, 300)
			await expect(toolbar).toBeInViewport()
			await expect(tabbar).toBeInViewport()
		})
	}

	for (const target of ['ホーム', 'アラート'] as const) {
		test(`アラートの先頭に新着が入っても${target}のバーと閲覧位置を保つ`, async ({ page, request }) => {
			let count = 30
			await page.route('**/api/alerts?filter=all**', async (route) => {
				const response = await route.fetch()
				const data = await response.json()
				const item = data.items[0]
				data.items = Array.from({ length: count }, (_, i) => ({
					...item,
					message: { ...item.message, ts: `${1700010000 + count - i}.000100` }
				}))
				await route.fulfill({ response, json: data })
			})
			await login(page)
			await page.locator('[data-tab="alerts"]').click()
			const alerts = page.locator('.nui-page-body').filter({ has: page.locator('.feed-item') })
			const items = alerts.locator('.feed-item')
			await expect(items).toHaveCount(count)
			const tabbar = page.locator('.nui-tabbar')
			const toolbar = page.locator('.nui-toolbar:visible')
			await scrollTo(alerts, 600)
			await expect(tabbar).not.toBeInViewport()
			await scrollTo(alerts, 500)
			await expect(tabbar).toBeInViewport({ ratio: 1 })
			// 先頭に行が増えても同じスレッドを追う。
			const anchor = alerts.locator('a[href$="/threads/1700010018.000100"]')
			await expect(anchor).toBeInViewport()
			const y = await anchor.evaluate((el) => el.getBoundingClientRect().top)
			if (target === 'ホーム') {
				await page.locator('[data-tab="home"]').click()
				await expect(channelItem(page, 'general')).toBeVisible()
				expect((await scrollMetrics(page.locator('.nui-page-body:visible'))).distanceToBottom).toBe(0)
			}

			count++
			const payload = {
				...sseMessage(`${1700010000 + count}.000100`, '新着アラート').data.payload,
				channel_id: 'C01ALERTS',
				source_kind: 'alert'
			}
			await request.post('/__test/sse', {
				data: { event: 'message_created', data: { channel_id: payload.channel_id, payload } }
			})
			await expect(items).toHaveCount(count)
			// ブラウザーのスクロールアンカーによる位置補正が実際に発生したことを確かめる。
			await expect.poll(async () => (await scrollMetrics(alerts)).top).toBeGreaterThan(500)
			await settle(page)
			await expect(toolbar).toHaveAttribute('data-hidden', 'false')
			await expect(tabbar).toHaveAttribute('data-hidden', 'false')
			if (target === 'ホーム') await page.locator('[data-tab="alerts"]').click()
			await expect(anchor).toBeInViewport()
			expect(await anchor.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(y, 0)

			// 補正後も上下の操作で隠して戻せる。
			await page.mouse.move(180, 380)
			await page.mouse.wheel(0, 120)
			await expect(tabbar).not.toBeInViewport()
			await page.mouse.wheel(0, -100)
			await expect(tabbar).toBeInViewport()
		})
	}

	test('広い画面ではアラート一覧を読み進めてもサイドバーのヘッダーが残る', async ({ page }) => {
		await setupLongLists(page)
		await login(page)
		await page.setViewportSize({ width: 1280, height: 800 })
		await page.goto('/tabs/alerts')
		const sidebar = page.locator('.nui-split-sidebar')
		const main = page.locator('.nui-split-main')
		await expect(main.locator('.feed-item').nth(29)).toBeVisible()
		await scrollTo(main.locator('.nui-page-body'), 300)
		await expect(main.locator('.nui-toolbar')).not.toBeInViewport()
		await scrollTo(sidebar.locator('.nui-page-body'), 300)
		await settle(page)
		await expect(sidebar.locator('.nui-toolbar')).toBeInViewport()
		await expect(page.locator('.nui-tabbar')).toHaveCount(0)
	})

	test('チャンネルを開いている間はタブバーを隠し、ホームは DOM に残り、戻るとホームが見える', async ({ page }) => {
		await login(page)
		for (const name of ['general', 'alertmanager', 'general']) {
			await channelItem(page, name).click()
			await settle(page)
			await expect(page).toHaveURL(/\/tabs\/home\/channels\//)
			await expect(page.locator('.nui-tabbar')).toHaveCount(0)
			await expect(page.locator('.channel-item').filter({ hasText: 'alertmanager' })).toHaveCount(1)
			await backButton(page).click()
			await settle(page)
			await expect(page).toHaveURL(/\/tabs\/home$/)
			await expect(channelItem(page, name)).toBeVisible()
			await expect(page.locator('.nui-tabbar')).toBeVisible()
		}
	})

	test('チャンネルを開くと一番下が見え、画像の読み込み後も一番下に留まる', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const scroller = chatScroller(page)
		await expect(async () => {
			const loaded = await page.locator('.slack-inline-image').first().evaluate((el) => {
				const img = el as HTMLImageElement
				return img.complete && img.naturalHeight > 0
			})
			expect(loaded).toBe(true)
			expect((await scrollMetrics(scroller)).distanceToBottom).toBeLessThan(8)
		}).toPass({ timeout: 5000 })
	})

	test('上へスクロールして古い履歴を読み込んでも、見ていたメッセージの位置が保たれる', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const scroller = chatScroller(page)
		const anchor = page.locator('#chat-msg-1700000041\\.000100')
		await expect(anchor).toBeVisible()
		await scrollTo(scroller, 0)
		await expect(page.locator('#chat-msg-1700000011\\.000100')).toHaveCount(1)
		const anchorTop = await anchor.evaluate((el) => el.getBoundingClientRect().top)
		expect(anchorTop).toBeGreaterThan(-40)
		expect(anchorTop).toBeLessThan(400)
	})

	test('上を読んでいる時の新着は「新着あり」を出し、一番下なら自動で追いかける', async ({ page, request }) => {
		await login(page)
		await openGeneral(page)
		const scroller = chatScroller(page)
		await scrollTo(scroller, 200)
		await page.waitForTimeout(100)
		const before = (await scrollMetrics(scroller)).top

		await request.post('/__test/sse', { data: sseMessage('1700009001.000100', 'SSE 新着テスト #1') })
		const button = page.locator('.new-messages-btn').filter({ visible: true })
		await expect(button).toBeVisible()
		expect(Math.abs((await scrollMetrics(scroller)).top - before)).toBeLessThan(4)

		await button.click()
		await expect(async () => {
			expect((await scrollMetrics(scroller)).distanceToBottom).toBeLessThan(8)
		}).toPass({ timeout: 3000 })
		await expect(button).toHaveCount(0)

		await request.post('/__test/sse', { data: sseMessage('1700009002.000100', 'SSE 新着テスト #2') })
		await expect(page.getByText('SSE 新着テスト #2')).toBeVisible()
		await expect(async () => {
			expect((await scrollMetrics(scroller)).distanceToBottom).toBeLessThan(8)
		}).toPass({ timeout: 3000 })
	})

	test('画面の高さが縮んでも (キーボード表示を想定)、一番下を見ていれば一番下に留まる', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const scroller = chatScroller(page)
		const size = page.viewportSize()!
		await page.setViewportSize({ width: size.width, height: Math.round(size.height * 0.55) })
		await expect(async () => {
			expect((await scrollMetrics(scroller)).distanceToBottom).toBeLessThan(8)
		}).toPass({ timeout: 3000 })
	})

	test('メッセージを送ると一覧の一番下に出る', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const composer = page.locator('.composer-input textarea').filter({ visible: true })
		await composer.fill('E2E からの送信テスト')
		await page.getByRole('button', { name: '送信' }).filter({ visible: true }).click()
		await expect(page.getByText('E2E からの送信テスト')).toBeVisible()
		await expect(composer).toHaveValue('')
		await expect(async () => {
			expect((await scrollMetrics(chatScroller(page))).distanceToBottom).toBeLessThan(8)
		}).toPass({ timeout: 3000 })
	})

	test('一覧のバーを隠してチャンネル・スレッドに進んでも入力欄と戻る操作が使える', async ({ page }) => {
		await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 })
		await setupLongLists(page)
		await login(page)
		await expect(channelItem(page, 'test-29')).toBeVisible()
		await scrollTo(page.locator('.nui-page-body:visible'), 180)
		await expect(page.locator('.nui-tabbar')).not.toBeInViewport()
		await expect(channelItem(page, 'general')).toBeInViewport({ ratio: 1 })
		await openGeneral(page)

		async function checkChatBars() {
			const scroller = chatScroller(page)
			await scrollTo(scroller, 200)
			await scrollTo(scroller, 400)
			await settle(page)
			expect((await scrollMetrics(scroller)).top).toBeGreaterThan(300)
			await expect(backButton(page)).toBeInViewport()
			await expect(page.locator('.composer-input textarea:visible')).toBeInViewport()
			await expect(page.locator('.nui-tabbar')).toHaveCount(0)
		}

		await checkChatBars()
		await page.getByText('25 件の返信').click()
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01GENERAL\/threads\/1700000080\.000100$/)
		await expect(page.getByText('スレッド返信 #25')).toBeVisible()
		await settle(page)
		await checkChatBars()
		await backButton(page).click()
		await settle(page)
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01GENERAL$/)
		await backButton(page).click()
		await settle(page)
		await expect(page.locator('.nui-toolbar:visible')).toBeInViewport()
		await expect(page.locator('.nui-tabbar')).toBeInViewport()
	})

	test('メッセージを長押しすると操作シートが開き、返信の無いメッセージのスレッドも開ける', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const row = page.locator('#chat-msg-1700000079\\.000100')
		// 触れる画面では右上の帯を出さない
		await expect(row.locator('.msg-actions')).toHaveCSS('width', '1px')
		await row.dispatchEvent('pointerdown', {
			pointerType: 'touch',
			pointerId: 1,
			isPrimary: true,
			button: 0,
			clientX: 120,
			clientY: 120
		})
		const dialog = page.getByRole('dialog')
		await expect(dialog).toBeVisible()
		await expect(dialog).toContainText('メッセージの操作')
		await dialog.getByRole('button', { name: '閉じる' }).click()
		await expect(dialog).toHaveCount(0)

		await row.dispatchEvent('pointerdown', {
			pointerType: 'touch',
			pointerId: 1,
			isPrimary: true,
			button: 0,
			clientX: 120,
			clientY: 120
		})
		await expect(dialog).toBeVisible()
		await dialog.getByRole('button', { name: 'スレッドを開く' }).click()
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01GENERAL\/threads\/1700000079\.000100$/)
		await expect(page.getByText('返信はまだない')).toBeVisible()

		// スレッド内の親メッセージにはスレッド操作が無いため、長押ししてもシートは出ない
		const parentInThread = page.locator('#chat-msg-1700000079\\.000100').filter({ visible: true }).last()
		await parentInThread.dispatchEvent('pointerdown', {
			pointerType: 'touch',
			pointerId: 1,
			isPrimary: true,
			button: 0,
			clientX: 120,
			clientY: 120
		})
		await page.waitForTimeout(600)
		await expect(page.getByRole('dialog')).toHaveCount(0)

		await settle(page)
		await backButton(page).click()
		await settle(page)
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01GENERAL$/)
	})

	test('ホーム画面 PWA では、左端からのスワイプで戻れる', async ({ page }) => {
		// ホーム画面で開いた PWA を再現する (navigator.standalone)
		await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
		await login(page)
		await openGeneral(page)
		const edge = page.locator('.nui-stack-edge').filter({ visible: true })
		await expect(edge).toHaveCount(1)
		const height = page.viewportSize()!.height
		await page.mouse.move(4, height / 2)
		await page.mouse.down()
		for (let x = 20; x <= 300; x += 40) await page.mouse.move(x, height / 2)
		await page.mouse.up()
		await expect(page).toHaveURL(/\/tabs\/home$/)
		await settle(page)
		await expect(channelItem(page, 'general')).toBeVisible()
	})

	test('Push 通知の URL (/channels/…/threads/…) は、アラートのスレッドと詳細を開く', async ({ page }) => {
		await login(page)
		await page.goto('/channels/C01ALERTS/threads/1700002000.000100')
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01ALERTS\/threads\/1700002000\.000100$/)
		await expect(page.locator('.history-detail-panel').filter({ visible: true })).toBeVisible()
		await expect(page.getByText('alertname:').filter({ visible: true })).toBeVisible()
		// 直接開いた画面からも、戻るでチャンネルへ戻れる
		await settle(page)
		await backButton(page).click()
		await settle(page)
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01ALERTS$/)
	})

	test('アラートタブと通知タブが分離され、それぞれの絞り込みとスレッド遷移ができる', async ({ page }) => {
		await login(page)
		await page.locator('.nui-tabbar-item[data-tab="alerts"]').click()
		await settle(page)
		const segment = (label: string) => page.getByRole('tab', { name: new RegExp(`^${label}`) }).filter({ visible: true })
		const items = page.locator('.feed-item').filter({ visible: true })
		await expect(items).toHaveCount(2)

		await segment('発生中').click()
		await expect(items).toHaveCount(1)
		await expect(items.first()).toContainText('KubeJobFailed')

		await segment('解決済み').click()
		await expect(items).toHaveCount(1)
		await expect(items.first()).toContainText('NodeHighCPU')

		await segment('発生中').click()
		await expect(items).toHaveCount(1)
		await items.first().click()
		await expect(page).toHaveURL(/\/tabs\/alerts\/channels\/C01ALERTS\/threads\/1700002000\.000100$/)
		await settle(page)
		await backButton(page).click()
		await settle(page)

		await page.locator('.nui-tabbar-item[data-tab="notifications"]').click()
		await settle(page)
		await expect(items).toHaveCount(1)
		await expect(items.first()).toContainText('monitoring-pwa を同期した')
	})

	test('ホームの検索から該当するスレッドを開ける', async ({ page }) => {
		await login(page)
		await page.locator('.nui-search-input').filter({ visible: true }).fill('メッセージ')
		const result = page.locator('.search-result-item').filter({ visible: true })
		await expect(result).toHaveCount(1)
		await result.click()
		await expect(page).toHaveURL(/\/channels\/C01GENERAL\/threads\/1700000080\.000100$/)
	})

	test('中身の無いチャンネルは、その旨を表示する', async ({ page }) => {
		await page.route('**/api/channels/C01ALERTS/messages**', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ messages: [], has_more: false }) })
		)
		await login(page)
		await channelItem(page, 'alertmanager').click()
		await expect(page.locator('.nui-empty').filter({ visible: true })).toContainText('まだメッセージはない')
	})

	test('DM はホームのチャンネルの下に並び、複数 bot の状態が個別に反映される', async ({ page, request }) => {
		await login(page)
		await expect(page.locator('.nui-list-title').filter({ hasText: 'ダイレクトメッセージ' })).toBeVisible()
		await expect(channelItem(page, 'nuage-bot')).toContainText('オンライン')
		await expect(channelItem(page, 'Echo Bot')).toContainText('オフライン')

		await channelItem(page, 'Echo Bot').click()
		await expect(page).toHaveURL(/\/channels\/D01TEST-U02ECHOBOT$/)
		await expect(page.getByText('Echo Bot はオフライン。送ったメッセージは残るが、すぐには返事が来ない。')).toBeVisible()

		await request.post('/__test/sse', {
			data: {
				event: 'bot_status',
				data: {
					type: 'bot_status',
					payload: { bot_id: 'B02ECHOBOT', user_id: 'U02ECHOBOT', name: 'echo-bot', online: true }
				}
			}
		})
		await expect(page.locator('.nui-toolbar-title-sub').filter({ visible: true }).last()).toHaveText('オンライン')
		await expect(page.getByText('Echo Bot はオフライン。送ったメッセージは残るが、すぐには返事が来ない。')).toHaveCount(0)

		await backButton(page).click()
		await settle(page)
		await expect(channelItem(page, 'Echo Bot')).toContainText('オンライン')
		await channelItem(page, 'nuage-bot').click()
		await expect(page).toHaveURL(/\/channels\/D01TEST-U01BOT$/)
	})

	test('設定のログアウトは確認してから行う', async ({ page }) => {
		await login(page)
		await page.locator('.nui-tabbar-item[data-tab="settings"]').click()
		await settle(page)
		await page.getByRole('button', { name: 'ログアウト' }).filter({ visible: true }).first().click()
		const dialog = page.getByRole('dialog')
		await expect(dialog).toContainText('ログアウトする？')
		await dialog.getByRole('button', { name: 'キャンセル' }).click()
		await expect(dialog).toHaveCount(0)
	})

	test('未知のパスはホームへ移る', async ({ page }) => {
		await login(page)
		await page.goto('/no-such-page')
		await expect(page).toHaveURL(/\/tabs\/home$/)
	})

	test('PC・タブレットの幅では、一覧・チャンネル・スレッドを左右に並べ、スレッド幅を調整・保存できる', async ({ page }) => {
		await login(page)
		await page.setViewportSize({ width: 1280, height: 800 })
		await page.goto('/tabs/home/channels/C01ALERTS/threads/1700002000.000100')
		await expect(page.locator('.nui-split-sidebar .channel-item').filter({ hasText: 'alertmanager' })).toHaveAttribute(
			'data-selected',
			'true'
		)
		await expect(page.locator('.nui-split-sidebar .nui-toolbar-title-sub')).toHaveCount(0)
		await expect(page.locator('.nui-split-main .nui-toolbar-title-main')).toHaveText('# alertmanager')
		await expect(page.locator('.nui-split-aside .history-detail-panel')).toBeVisible()
		await expect(page.locator('.nui-tabbar')).toHaveCount(0)

		// 境界のセパレーターをドラッグしてスレッドペインの幅を広げ、リロード後も保持される
		const resizer = page.getByRole('separator', { name: 'スレッドペインの幅を調整' })
		await expect(resizer).toHaveAttribute('aria-valuenow', '420')
		const box = (await resizer.boundingBox())!
		const startX = box.x + box.width / 2
		const startY = box.y + box.height / 2
		await page.mouse.move(startX, startY)
		await page.mouse.down()
		await page.mouse.move(startX - 100, startY)
		await page.mouse.up()
		await expect(resizer).toHaveAttribute('aria-valuenow', '520')

		await page.reload()
		await expect(page.getByRole('separator', { name: 'スレッドペインの幅を調整' })).toHaveAttribute('aria-valuenow', '520')

		// ダブルクリックで初期幅 (420) に戻る
		await page.getByRole('separator', { name: 'スレッドペインの幅を調整' }).dblclick()
		await expect(page.getByRole('separator', { name: 'スレッドペインの幅を調整' })).toHaveAttribute('aria-valuenow', '420')

		// スレッドを閉じるとチャンネルだけになる
		await page.getByRole('button', { name: '閉じる' }).click()
		await expect(page).toHaveURL(/\/tabs\/home\/channels\/C01ALERTS$/)
		await expect(page.locator('.nui-split-aside')).toHaveCount(0)
	})

	test('ホームの検索では入力直後 (デバウンス中) から読み込み中を表示する', async ({ page }) => {
		await page.route('**/api/search**', async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 250))
			await route.continue()
		})
		await login(page)
		await page.locator('.nui-search-input').filter({ visible: true }).fill('メッセージ')
		await expect(page.locator('.nui-list-header').filter({ hasText: '検索結果' }).locator('.nui-spinner')).toBeVisible()
		await expect(page.locator('.search-result-item').filter({ visible: true })).toHaveCount(1)
	})

	test('アラート・通知・チャンネルの取得失敗時は空表示に化けずエラーと再読み込み導線を出す', async ({ page }) => {
		let alertsFailed = false
		await page.route('**/api/alerts?filter=all**', async (route) => {
			if (!alertsFailed) {
				alertsFailed = true
				await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) })
				return
			}
			await route.continue()
		})
		let channelFailed = false
		await page.route('**/api/channels/C01ALERTS/messages**', async (route) => {
			if (!channelFailed) {
				channelFailed = true
				await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) })
				return
			}
			await route.continue()
		})

		await login(page)
		await page.locator('.nui-tabbar-item[data-tab="alerts"]').click()
		await settle(page)
		await expect(page.locator('.nui-empty').filter({ visible: true })).toContainText('アラートを読み込めなかった。')
		await page.getByRole('button', { name: '再読み込み' }).filter({ visible: true }).click()
		await expect(page.locator('.feed-item').filter({ visible: true })).toHaveCount(2)

		await page.locator('.nui-tabbar-item[data-tab="home"]').click()
		await settle(page)
		await channelItem(page, 'alertmanager').click()
		await expect(page.locator('.nui-empty').filter({ visible: true })).toContainText('メッセージを読み込めなかった。')
		await page.getByRole('button', { name: '再読み込み' }).filter({ visible: true }).click()
		await expect(page.getByText('KubeJobFailed').filter({ visible: true })).toBeVisible()
	})

	test('設定のプッシュ通知スイッチは SW 未登録でもタイムアウト後に確認中状態が解除される', async ({ page }) => {
		await login(page)
		await page.locator('.nui-tabbar-item[data-tab="settings"]').click()
		const pushToggle = page.getByRole('switch', { name: 'プッシュ通知を受け取る' }).filter({ visible: true })
		await expect(pushToggle).toBeVisible()
		await expect(pushToggle).toHaveAttribute('aria-busy', 'true')
		await settle(page)
		await expect(pushToggle).not.toHaveAttribute('aria-busy', 'true', { timeout: 5000 })
		await expect(pushToggle).toHaveAttribute('data-checked', 'false')
	})

	test('チャット入力で @ メンション補完から bot を挿入して送信できる', async ({ page }) => {
		await login(page)
		await openGeneral(page)
		const composer = page.locator('.composer-input textarea').filter({ visible: true })
		await composer.fill('@ec')
		const listbox = page.getByRole('listbox', { name: 'メンション候補' })
		await expect(listbox).toBeVisible()
		await listbox.getByRole('option', { name: /Echo Bot/ }).click()
		await expect(composer).toHaveValue('@echo-bot ')
		await page.getByRole('button', { name: '送信' }).filter({ visible: true }).click()
		await expect(page.getByText('@echo-bot')).toBeVisible()
	})

	test('iPhone 幅でチャンネル名→詳細→通知から3段階設定を切り替え、再読み込み後も保持される', async ({
		page,
		request
	}) => {
		await request.post('/__test/reset-notifications')
		await login(page)

		// 1. #keel を開いて、チャンネル名からチャンネル詳細を開き、「通知」から無音にする
		await channelItem(page, 'keel').click()
		await settle(page)
		await page.getByRole('button', { name: '# keel の詳細を開く' }).filter({ visible: true }).click()
		const dialog = page.getByRole('dialog')
		await expect(dialog).toBeVisible()
		await expect(dialog).toContainText('# keel')
		await dialog.getByText('通知', { exact: true }).click()
		await expect(dialog).toContainText('# keel の通知')
		await expect(dialog).toContainText('現在: 通常')

		// モバイル幅でもシートが画面からはみ出さない
		const box = (await dialog.boundingBox())!
		expect(box.width).toBeLessThanOrEqual(page.viewportSize()!.width)

		await dialog.getByRole('radio', { name: /無音/ }).click()
		await expect(dialog).toContainText('現在: 無音')
		await dialog.getByRole('button', { name: '閉じる' }).click()
		await expect(dialog).toHaveCount(0)

		// 2. #argocd を開いてキーボード操作（矢印キー）でオフに設定する
		await backButton(page).click()
		await settle(page)
		await expect(channelItem(page, 'keel').locator('.channel-nav-notif-icon[data-mode="silent"]')).toBeVisible()

		await channelItem(page, 'argocd').click()
		await settle(page)
		await page.getByRole('button', { name: '# argocd の詳細を開く' }).filter({ visible: true }).click()
		await expect(dialog).toBeVisible()
		await dialog.getByText('通知', { exact: true }).click()
		const normalRadio = dialog.getByRole('radio', { name: /通常/ })
		await normalRadio.focus()
		await page.keyboard.press('ArrowDown')
		await expect(dialog).toContainText('現在: 無音')
		await expect(dialog.getByRole('radio', { name: /無音/ })).toBeFocused()
		await page.keyboard.press('ArrowDown')
		await expect(dialog).toContainText('現在: オフ')
		await dialog.getByRole('button', { name: '閉じる' }).click()
		await backButton(page).click()
		await settle(page)

		// 3. 再読み込み後も #alertmanager=通常, #keel=無音, #argocd=オフ が復元される
		await page.reload()
		await expect(page.locator('.nui-tabbar')).toBeVisible()
		await expect(channelItem(page, 'keel').locator('.channel-nav-notif-icon[data-mode="silent"]')).toBeVisible()
		await expect(channelItem(page, 'argocd').locator('.channel-nav-notif-icon[data-mode="off"]')).toBeVisible()
		await expect(channelItem(page, 'alertmanager').locator('.channel-nav-notif-icon')).toHaveCount(0)

		await channelItem(page, 'keel').click()
		await settle(page)
		await expect(
			page.getByRole('button', { name: '# keel の通知設定（現在: 無音）' }).filter({ visible: true })
		).toBeVisible()
	})

	test('デスクトップ幅では会話上部の通知アイコンから直接通知設定を開いて切り替えできる', async ({
		page,
		request
	}) => {
		await request.post('/__test/reset-notifications')
		await login(page)
		await page.setViewportSize({ width: 1280, height: 800 })
		await page.goto('/tabs/home/channels/C03KEEL')

		const notifBtn = page.getByRole('button', { name: '# keel の通知設定（現在: 通常）' }).filter({ visible: true })
		await expect(notifBtn).toBeVisible()
		await notifBtn.click()

		const dialog = page.getByRole('dialog')
		await expect(dialog).toBeVisible()
		await expect(dialog).toContainText('# keel の通知')
		await dialog.getByRole('radio', { name: /無音/ }).click()
		await expect(dialog).toContainText('現在: 無音')
		await dialog.getByRole('button', { name: '閉じる' }).click()

		await expect(
			page.getByRole('button', { name: '# keel の通知設定（現在: 無音）' }).filter({ visible: true })
		).toBeVisible()
		await page.evaluate(() => localStorage.setItem('nuage-notify:preferences', JSON.stringify({ version: 1, data: { locale: 'en' } })))
		await page.reload()
		await page.getByRole('button', { name: 'Notification settings for # keel (currently Silent)' }).click()
		await expect(dialog).toContainText('Current: Silent')
		await page.route('**/api/channels/C03KEEL/notification', route => route.fulfill({ status: 503 }), { times: 1 })
		await dialog.getByRole('radio', { name: /Off/ }).click()
		await expect(page.getByText('Failed to save channel notification settings (HTTP 503).')).toBeVisible()
		await expect(dialog.getByRole('radio', { name: /Silent/ })).toBeChecked()

		await dialog.getByRole('radio', { name: /Normal/ }).click()
		await expect(dialog).toContainText('Current: Normal')
		await page.keyboard.press('Escape')
		await expect(dialog).toHaveCount(0)
		await page.reload()
		await expect(page.getByRole('button', { name: 'Notification settings for # keel (currently Normal)' })).toBeVisible()
	})
})
