import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { useIntl } from 'react-intl'
import { verifyTranslations } from '../scripts/i18n-verify.mjs'
import { formatAppError } from '../src/i18n/errors'
import { I18nProvider } from '../src/i18n/I18nProvider'
import { commonMessages, uiMessages } from '../src/i18n/messages'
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

describe('I18nProvider と複数形・エラー・日時フォーマット', () => {
	function Probe() {
		const intl = useIntl()
		return createElement(
			'div',
			null,
			createElement('span', { 'data-testid': 'reply-1' }, intl.formatMessage(commonMessages.repliesCount, { count: 1 })),
			createElement('span', { 'data-testid': 'reply-3' }, intl.formatMessage(commonMessages.repliesCount, { count: 3 })),
			createElement('span', { 'data-testid': 'badge-1' }, intl.formatMessage(uiMessages.badgeCount, { count: 1 })),
			createElement('span', { 'data-testid': 'badge-2' }, intl.formatMessage(uiMessages.badgeCount, { count: 2 })),
			createElement('span', { 'data-testid': 'err-http' }, formatAppError(intl, { code: 'auth.http_error', status: 503 }) ?? '')
		)
	}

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

describe('FormatJS 翻訳検証 (i18n-verify)', () => {
	test('現在の翻訳カタログは欠落・余剰キー・ICU 不備がなく通る', () => {
		const result = verifyTranslations()
		expect(result.count).toBeGreaterThan(50)
		expect(result.catalogs).toBeGreaterThanOrEqual(1)
	})

	test('翻訳キー欠落・余剰キー・変数欠落・ICU 構文不備を検出して失敗し、正常なコピーは通る', () => {
		const enCatalog = JSON.parse(
			fs.readFileSync(path.resolve(import.meta.dir, '../src/i18n/locales/en.json'), 'utf8')
		) as Record<string, string>
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuage-i18n-test-'))
		try {
			const testCatalogFile = path.join(tmpDir, 'en.json')

			// 一時ディレクトリの有効なコピーは supportedLocales: ['ja'] で正しく通る
			fs.writeFileSync(testCatalogFile, JSON.stringify(enCatalog), 'utf8')
			expect(
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja'] }).count
			).toBeGreaterThan(50)

			// 1. 翻訳キー欠落
			const missing = { ...enCatalog }
			delete missing['nav.home']
			fs.writeFileSync(testCatalogFile, JSON.stringify(missing), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja'] })
			).toThrow(/Missing translation keys for locale en[\s\S]*nav\.home/)

			// 2. 余剰キー
			const extra = { ...enCatalog, 'unknown.extra.key': 'extra' }
			fs.writeFileSync(testCatalogFile, JSON.stringify(extra), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja'] })
			).toThrow(/Extra translation keys for locale en[\s\S]*unknown\.extra\.key/)

			// 3. 変数欠落 ({botName})
			const missingArg = { ...enCatalog, 'channel.dmIntro': 'Direct message history.' }
			fs.writeFileSync(testCatalogFile, JSON.stringify(missingArg), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja'] })
			).toThrow(/structurally different[\s\S]*channel\.dmIntro/)

			// 4. ICU 構文不備
			const brokenIcu = { ...enCatalog, 'common.repliesCount': '{count, plural, broken' }
			fs.writeFileSync(testCatalogFile, JSON.stringify(brokenIcu), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja'] })
			).toThrow(/Invalid ICU syntax for key "common\.repliesCount"/)

			// 5. supportedLocales にある言語のカタログファイル欠落
			expect(() =>
				verifyTranslations({ catalogFiles: [testCatalogFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Missing translation catalog for supported locale "en"/)
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true })
		}
	})
})
