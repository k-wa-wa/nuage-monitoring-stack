import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createIntl as createCoreIntl, createIntlCache } from '@formatjs/intl'
import { createT as createNuageT } from '@nuage/ui/intl'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import i18nConfig from '../nuage-i18n.config.mjs'
import jaCatalogData from '../src/i18n/locales/ja.json'
import { notificationModeLabelId } from '../src/i18n/channelNotifications'
import { formatAppError } from '../src/i18n/errors'
import type { MessageArgs } from '../src/i18n/generated/messageArgs'
import { I18nProvider } from '../src/i18n/I18nProvider'
import { createT } from '../src/i18n/t'
import { useT } from '../src/i18n/useT'
import type { ChannelNotificationMode } from '../src/types/chat'
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../src/types/i18n'
import { classifyDayLabel, formatMessageTime } from '../src/utils/date'
import { detectBrowserLocale, matchSupportedLocale, resolveLocale } from '../src/utils/locale'

let dom: JSDOM
let savedGlobals: Partial<Record<'window' | 'document' | 'navigator' | 'HTMLElement' | 'Node', unknown>>
let renderFn: typeof import('@testing-library/react').render
let cleanupFn: typeof import('@testing-library/react').cleanup
let withinFn: typeof import('@testing-library/react').within

beforeAll(async () => {
	dom = new JSDOM('<!doctype html><html lang="ja"><body></body></html>', { url: 'http://localhost/' })
	savedGlobals = {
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
	;({ render: renderFn, cleanup: cleanupFn, within: withinFn } = await import('@testing-library/react'))
})

afterAll(() => {
	for (const [k, v] of Object.entries(savedGlobals)) {
		if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
		else (globalThis as Record<string, unknown>)[k] = v
	}
	dom.window.close()
})

afterEach(() => {
	cleanupFn?.()
	if (dom) dom.window.document.body.innerHTML = ''
})

describe('ロケール判定 (resolveLocale / detectBrowserLocale)', () => {
	test('BCP 47 タグを対応ロケールへ照合する', () => {
		expect(matchSupportedLocale('ja')).toBe('ja')
		expect(matchSupportedLocale('ja-JP')).toBe('ja')
		expect(matchSupportedLocale('en-US')).toBe('en')
		expect(matchSupportedLocale('en_GB')).toBe('en')
		expect(matchSupportedLocale('fr-FR')).toBeNull()
	})

	test('保存済み選択 → ブラウザーの優先言語のうち対応する最初の言語 → 日本語の順で解決する', () => {
		expect(detectBrowserLocale(['fr-FR', 'en-US', 'ja'])).toBe('en')
		expect(detectBrowserLocale(['de-DE', 'ja-JP', 'en'])).toBe('ja')
		expect(detectBrowserLocale(['fr-FR', 'es-ES'])).toBeNull()

		expect(resolveLocale('en', ['ja-JP'])).toBe('en')
		expect(resolveLocale('invalid', ['en-GB', 'ja'])).toBe('en')
		expect(resolveLocale(null, ['fr-FR', 'en-US'])).toBe('en')
		expect(resolveLocale(null, ['fr-FR', 'de-DE'])).toBe('ja')
	})
})

describe('I18nProvider と t()・複数形・エラー・日時フォーマット', () => {
	function Probe() {
		const t = useT()
		return createElement(
			'div',
			null,
			createElement('span', { 'data-testid': 'reply-1' }, t('common.repliesCount', { count: 1 })),
			createElement('span', { 'data-testid': 'reply-3' }, t('common.repliesCount', { count: 3 })),
			createElement('span', { 'data-testid': 'badge-1' }, t('ui.badgeCount', { count: 1 })),
			createElement('span', { 'data-testid': 'badge-2' }, t('ui.badgeCount', { count: 2 })),
			createElement('span', { 'data-testid': 'err-http' }, formatAppError(t, { code: 'auth.http_error', status: 503 }) ?? '')
		)
	}

	test('React 非依存の createT でも @formatjs/intl 経由で文言を解決でき、未知の通知モードは normal にフォールバックする', () => {
		const coreIntl = createCoreIntl({ locale: 'ja', messages: jaCatalogData }, createIntlCache())
		const t = createT(coreIntl)
		const nuageT = createNuageT<MessageArgs>(coreIntl)
		expect(t('alerts.title')).toBe('アラート')
		expect(nuageT('alerts.title')).toBe('アラート')
		expect(t('common.repliesCount', { count: 2 })).toBe('2 件の返信')
		expect(formatAppError(t, { code: 'auth.http_error', status: 503 })).toBe('ログインに失敗した (HTTP 503)。')
		expect(notificationModeLabelId('unexpected' as unknown as ChannelNotificationMode)).toBe(
			'channelDetails.notifications.normal.label'
		)
	})

	test('ロケールに応じて html の lang 属性を同期し、複数形とエラーを整形する', () => {
		const container = dom.window.document.createElement('div')
		dom.window.document.body.appendChild(container)
		const { rerender } = renderFn(createElement(I18nProvider, { locale: 'ja' }, createElement(Probe)), {
			container
		})
		const view = withinFn(container)
		expect(dom.window.document.documentElement.lang).toBe('ja')
		expect(view.getByTestId('reply-1').textContent).toBe('1 件の返信')
		expect(view.getByTestId('reply-3').textContent).toBe('3 件の返信')
		expect(view.getByTestId('badge-1').textContent).toBe('1 件')
		expect(view.getByTestId('err-http').textContent).toBe('ログインに失敗した (HTTP 503)。')

		rerender(createElement(I18nProvider, { locale: 'en' }, createElement(Probe)))
		expect(dom.window.document.documentElement.lang).toBe('en')
		expect(view.getByTestId('reply-1').textContent).toBe('1 reply')
		expect(view.getByTestId('reply-3').textContent).toBe('3 replies')
		expect(view.getByTestId('badge-1').textContent).toBe('1 item')
		expect(view.getByTestId('badge-2').textContent).toBe('2 items')
		expect(view.getByTestId('err-http').textContent).toBe('Sign-in failed (HTTP 503).')
	})

	test('日時の整形は同じ日付区切り意味を保ちつつ選択ロケールで整形する', () => {
		const now = new Date(2026, 10, 26, 15, 30)
		const sameDay = new Date(2026, 10, 26, 9, 5).toISOString()
		const noon = new Date(2026, 10, 26, 12, 5).toISOString()
		const midnight = new Date(2026, 10, 26, 0, 5).toISOString()
		const sameYear = new Date(2026, 10, 24, 14, 5).toISOString()
		const lastYear = new Date(2025, 10, 24, 14, 5).toISOString()

		expect(formatMessageTime(sameDay, true, now, 'ja')).toBe('09:05')
		expect(formatMessageTime(noon, true, now, 'ja')).toBe('12:05')
		expect(formatMessageTime(sameDay, true, now, 'en')).toBe('09:05')
		expect(formatMessageTime(noon, true, now, 'en')).toBe('12:05')
		expect(formatMessageTime(midnight, true, now, 'en')).toBe('00:05')

		expect(formatMessageTime(sameDay, false, now, 'ja')).toBe('09:05')
		expect(formatMessageTime(sameYear, false, now, 'ja')).toBe('11/24 14:05')
		expect(formatMessageTime(lastYear, false, now, 'ja')).toBe('2025/11/24 14:05')

		expect(formatMessageTime(sameDay, false, now, 'en')).toMatch(/9:05\s*AM/)
		expect(formatMessageTime(noon, false, now, 'en')).toMatch(/12:05\s*PM/)
		expect(formatMessageTime(sameYear, false, now, 'en')).toContain('Nov 24')
		expect(formatMessageTime(lastYear, false, now, 'en')).toContain('2025')

		expect(classifyDayLabel(sameDay, now).kind).toBe('today')
		expect(classifyDayLabel(new Date(2026, 10, 25, 10, 0).toISOString(), now).kind).toBe('yesterday')
		expect(classifyDayLabel(sameYear, now).kind).toBe('same_year')
		expect(classifyDayLabel(lastYear, now).kind).toBe('other_year')
	})
})

describe('翻訳カタログと @nuage/ui CLI 検証 (nuage-i18n-verify)', () => {
	test('nuage-i18n.config.mjs のロケール設定が src/types/i18n.ts と一致し、翻訳カタログが CLI 検証を通る', () => {
		expect(i18nConfig.supportedLocales).toEqual(SUPPORTED_LOCALES.map((entry) => entry.code))
		expect(i18nConfig.sourceLocale).toBe(DEFAULT_LOCALE)

		const frontendDir = path.resolve(import.meta.dir, '..')
		const verifyBin = path.join(frontendDir, 'node_modules/.bin/nuage-i18n-verify')
		const stdout = execFileSync(verifyBin, [], { cwd: frontendDir, encoding: 'utf8' })
		expect(stdout).toMatch(/i18n verified: \d+ messages across 2 translation catalog\(s\)\./)

		const jaCatalog = JSON.parse(
			fs.readFileSync(path.join(frontendDir, 'src/i18n/locales/ja.json'), 'utf8')
		) as Record<string, string>
		const enCatalog = JSON.parse(
			fs.readFileSync(path.join(frontendDir, 'src/i18n/locales/en.json'), 'utf8')
		) as Record<string, string>
		expect(Object.keys(jaCatalog)).toEqual(Object.keys(enCatalog))
		expect(Object.keys(jaCatalog).length).toBeGreaterThan(50)
	})
})
