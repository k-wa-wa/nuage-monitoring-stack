import { expect, test, type Page } from '@playwright/test'

async function settle(page: Page) {
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
			.every((a) => a.playState !== 'running')
	)
	await page.waitForTimeout(50)
}

test.describe('Nuage Notify 多言語対応 (i18n) E2E', () => {
	test.describe('ブラウザー言語が英語 (en-US) の初期表示', () => {
		test.use({ locale: 'en-US' })

		test('初回描画から英語 UI になり html の lang が en になる', async ({ page }) => {
			await page.goto('/')
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')
			await expect(page.getByText('Cluster notifications & bot chat')).toBeVisible()
			await expect(page.getByLabel('Passphrase')).toBeVisible()
			const signInBtn = page.getByRole('button', { name: 'Sign in' })
			await expect(signInBtn).toBeVisible()

			await page.locator('#passphrase-input').fill('nuage-preview')
			await signInBtn.click()
			await expect(page.locator('nav.nui-tabbar[aria-label="Tabs"]')).toBeVisible()
			await expect(page.locator('.nui-tabbar-item[data-tab="home"]')).toContainText('Home')
			await expect(page.locator('.nui-tabbar-item[data-tab="alerts"]')).toContainText('Alerts')
			await expect(page.locator('.nui-tabbar-item[data-tab="notifications"]')).toContainText('Notifications')
			await expect(page.locator('.nui-tabbar-item[data-tab="settings"]')).toContainText('Settings')
			await expect(page.locator('.nui-tabbar-item[data-tab="home"] .nui-badge')).toHaveAttribute('aria-label', '2 items')

			await page.locator('.channel-item').filter({ hasText: 'general' }).filter({ visible: true }).first().click()
			await expect(page.getByText('25 replies')).toBeVisible()
			await expect(page.locator('.nui-back-button').filter({ visible: true }).last()).toHaveAttribute('aria-label', 'Back')
		})
	})

	test.describe('非対応のブラウザー言語 (fr-FR) のフォールバック', () => {
		test.use({ locale: 'fr-FR' })

		test('非対応言語では日本語にフォールバックし html の lang が ja になる', async ({ page }) => {
			await page.goto('/')
			await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
			await expect(page.getByRole('button', { name: 'ログイン' })).toBeVisible()
		})
	})

	test.describe('設定画面での言語切り替えと永続化', () => {
		test.use({ locale: 'ja-JP' })

		test('再読み込みなしで英語・日本語を切り替えられ、リロード後も維持される', async ({ page }) => {
			await page.goto('/')
			await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
			await page.locator('#passphrase-input').fill('nuage-preview')
			await page.getByRole('button', { name: 'ログイン' }).click()
			await expect(page.locator('.nui-tabbar')).toBeVisible()

			await page.locator('.nui-tabbar-item[data-tab="settings"]').click()
			await settle(page)
			await expect(page.getByRole('radiogroup', { name: '表示言語' })).toBeVisible()

			// 初期状態は日本語が選択済みで、グループ全体で Tab 停止は選択中項目のみ・矢印キーで変更できる
			const jaRadio = page.getByRole('radio', { name: '日本語' })
			const enRadio = page.getByRole('radio', { name: 'English' })
			const pushSwitchJa = page.getByRole('switch', { name: 'プッシュ通知を受け取る' })
			await expect(jaRadio).toBeChecked()
			await expect(enRadio).not.toBeChecked()
			await expect(pushSwitchJa).toBeEnabled()

			await jaRadio.focus()
			await expect(jaRadio).toBeFocused()
			await page.keyboard.press('Tab')
			await expect(enRadio).not.toBeFocused()
			await expect(pushSwitchJa).toBeFocused()
			await page.keyboard.press('Shift+Tab')
			await expect(jaRadio).toBeFocused()

			// 矢印キー (ArrowDown) で再読み込みなしで English へ切り替わり、フォーカスと選択状態が追従する
			await page.keyboard.press('ArrowDown')
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')
			const enRadioAfterSwitch = page.getByRole('radio', { name: 'English' })
			const jaRadioAfterSwitch = page.getByRole('radio', { name: 'Japanese (日本語)' })
			await expect(enRadioAfterSwitch).toBeChecked()
			await expect(enRadioAfterSwitch).toBeFocused()
			await expect(jaRadioAfterSwitch).not.toBeChecked()
			await expect(page.locator('.nui-toolbar-title-main').filter({ visible: true }).last()).toHaveText('Settings')
			await expect(page.getByRole('radiogroup', { name: 'Language' })).toBeVisible()
			await expect(page.locator('.nui-tabbar-item[data-tab="home"]')).toContainText('Home')

			// 英語選択中もグループ内の Tab 停止は選択済みの English のみ
			await page.keyboard.press('Tab')
			await expect(page.getByRole('switch', { name: 'Receive push notifications' })).toBeFocused()
			await page.keyboard.press('Shift+Tab')
			await expect(enRadioAfterSwitch).toBeFocused()
			await expect(jaRadioAfterSwitch).not.toBeFocused()

			// 末尾からの ArrowDown で先頭 (日本語) へ、先頭からの ArrowUp で末尾 (English) へ循環する
			await page.keyboard.press('ArrowDown')
			await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
			await expect(jaRadio).toBeChecked()
			await expect(jaRadio).toBeFocused()
			await page.keyboard.press('ArrowUp')
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')
			await expect(enRadioAfterSwitch).toBeChecked()
			await expect(enRadioAfterSwitch).toBeFocused()

			// 英語選択中にテスト通知を送ると英語の title / body が /api/test-notify へ渡る
			const testNotifyPayloads: Array<{ title?: string; body?: string; level?: string }> = []
			await page.route('**/api/test-notify', async (route) => {
				testNotifyPayloads.push(route.request().postDataJSON() as { title?: string; body?: string; level?: string })
				await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
			})
			await page.locator('.nui-list-item').filter({ hasText: 'Send test notification' }).filter({ visible: true }).click()
			await expect.poll(() => testNotifyPayloads.length).toBe(1)
			expect(testNotifyPayloads[0]).toEqual({
				title: 'Test notification',
				body: 'This is a test notification from Nuage Notify.',
				level: 'success'
			})
			await expect(page.getByText('Test notification requested.')).toBeVisible()

			// リロード後も英語表示と html[lang="en"] が維持される
			await page.reload()
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')
			await expect(page.locator('.nui-tabbar-item[data-tab="home"]')).toContainText('Home')

			// エラー時も英語メッセージと再読み込み導線が表示される
			await page.route('**/api/alerts?filter=all**', (route) =>
				route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) })
			)
			await page.locator('.nui-tabbar-item[data-tab="alerts"]').click()
			await settle(page)
			await expect(page.locator('.nui-empty').filter({ visible: true })).toContainText('Failed to load alerts.')
			await expect(page.getByRole('button', { name: 'Reload' }).filter({ visible: true })).toBeVisible()

			// 日本語に戻すと即座に日本語へ切り替わる
			await page.locator('.nui-tabbar-item[data-tab="settings"]').click()
			await settle(page)
			await page.getByRole('radio', { name: 'Japanese (日本語)' }).click()
			await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
			await expect(page.locator('.nui-toolbar-title-main').filter({ visible: true }).last()).toHaveText('設定')
		})

		test('PC 幅でスレッドペイン幅と表示言語が両方保存され @nuage/ui ラベルも英語になる', async ({ page }) => {
			await page.setViewportSize({ width: 1280, height: 800 })
			await page.goto('/')
			await page.locator('#passphrase-input').fill('nuage-preview')
			await page.getByRole('button', { name: 'ログイン' }).click()
			await page.goto('/tabs/home/channels/C01ALERTS/threads/1700002000.000100')

			const resizer = page.getByRole('separator', { name: 'スレッドペインの幅を調整' })
			await expect(resizer).toBeVisible()
			const box = (await resizer.boundingBox())!
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
			await page.mouse.down()
			await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2)
			await page.mouse.up()
			await expect(resizer).toHaveAttribute('aria-valuenow', '500')

			await page.locator('.nui-split-sidebar .nui-list-item').filter({ hasText: '設定' }).click()
			await page.getByRole('radio', { name: 'English' }).click()
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')

			await page.reload()
			await expect(page.locator('html')).toHaveAttribute('lang', 'en')
			await page.goto('/tabs/home/channels/C01ALERTS/threads/1700002000.000100')
			await expect(page.getByRole('separator', { name: 'Resize thread pane' })).toHaveAttribute('aria-valuenow', '500')
			await expect(page.getByRole('button', { name: 'Close' })).toBeVisible()
			await expect(page.getByPlaceholder('Search')).toBeVisible()
		})
	})
})
