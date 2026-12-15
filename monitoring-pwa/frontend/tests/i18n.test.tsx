import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createIntl as createCoreIntl, createIntlCache } from '@formatjs/intl'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { generateMessageArgsSource } from '../scripts/i18n/generate-types.mjs'
import { verifyTranslations } from '../scripts/i18n/i18n-verify.mjs'
import jaCatalogData from '../src/i18n/locales/ja.json'
import { notificationModeLabelId } from '../src/i18n/channelNotifications'
import { formatAppError } from '../src/i18n/errors'
import { I18nProvider } from '../src/i18n/I18nProvider'
import { createT } from '../src/i18n/t'
import { useT } from '../src/i18n/useT'
import type { ChannelNotificationMode } from '../src/types/chat'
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
		expect(t('alerts.title')).toBe('アラート')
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

describe('ICU 引数型生成 (generate-types)', () => {
	test('ICU 構文から期待どおりの引数型を生成し、重複引数を統合し、タグや矛盾型を拒否する', () => {
		const source = generateMessageArgsSource({
			catalog: {
				'common.none': '固定文言',
				'common.plain': '{name} さん',
				'common.count': '{count, plural, other{{count, number} 件}}',
				'common.pluralPlain': '{n, plural, other{{n} 件}}',
				'common.ordinal': '{rank, selectordinal, one{#位} other{#位}}',
				'common.when': '{d, date} {t, time}',
				'common.stringWithNumber': '{x} {x, number}',
				'common.stringWithDate': '{x} {x, date}',
				'common.selectWithOther': '{kind, select, alert{警告} dm{DM} other{その他}}'
			}
		})

		expect(source).toContain("'common.none': {}")
		expect(source).toContain("'common.plain': { name: string }")
		expect(source).toContain("'common.count': { count: number }")
		expect(source).toContain("'common.pluralPlain': { n: number }")
		expect(source).toContain("'common.ordinal': { rank: number }")
		expect(source).toContain("'common.when': { d: Date | number; t: Date | number }")
		expect(source).toContain("'common.stringWithNumber': { x: number }")
		expect(source).toContain("'common.stringWithDate': { x: Date | number }")
		expect(source).toContain("'common.selectWithOther': { kind: 'alert' | 'dm' | string }")

		expect(() =>
			generateMessageArgsSource({
				catalog: { 'common.tag': '<bold>強調</bold>' }
			})
		).toThrow(/Rich text tag "<bold>" is not supported/)

		expect(() =>
			generateMessageArgsSource({
				catalog: { 'common.conflict': '{x, number} {x, select, a{1} other{2}}' }
			})
		).toThrow(/Incompatible ICU argument types for "x"/)
	})
})

describe('FormatJS 翻訳検証 (i18n-verify)', () => {
	test('現在の翻訳カタログは欠落・余剰キー・ICU 不備・型生成物の陳腐化・禁止 API 利用がなく通る', () => {
		const result = verifyTranslations()
		expect(result.count).toBeGreaterThan(50)
		expect(result.catalogs).toBe(2)

		const jaCatalog = JSON.parse(
			fs.readFileSync(path.resolve(import.meta.dir, '../src/i18n/locales/ja.json'), 'utf8')
		) as Record<string, string>
		const enCatalog = JSON.parse(
			fs.readFileSync(path.resolve(import.meta.dir, '../src/i18n/locales/en.json'), 'utf8')
		) as Record<string, string>
		expect(Object.keys(jaCatalog)).toEqual(Object.keys(enCatalog))
	})

	test('ja.json / en.json のキー欠落・余剰・構造不一致・空文字・ICU 不備・生成物ズレ・禁止 API を検出する', () => {
		const jaCatalog = JSON.parse(
			fs.readFileSync(path.resolve(import.meta.dir, '../src/i18n/locales/ja.json'), 'utf8')
		) as Record<string, string>
		const enCatalog = JSON.parse(
			fs.readFileSync(path.resolve(import.meta.dir, '../src/i18n/locales/en.json'), 'utf8')
		) as Record<string, string>
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuage-i18n-test-'))
		try {
			const tmpJaFile = path.join(tmpDir, 'ja.json')
			const tmpEnFile = path.join(tmpDir, 'en.json')

			// 0. 一時ディレクトリの有効なコピーは supportedLocales: ['ja', 'en'] で正しく通る
			fs.writeFileSync(tmpJaFile, JSON.stringify(jaCatalog), 'utf8')
			fs.writeFileSync(tmpEnFile, JSON.stringify(enCatalog), 'utf8')
			expect(
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] }).count
			).toBeGreaterThan(50)

			// 1. en.json の翻訳キー欠落
			const missingEn = { ...enCatalog }
			delete missingEn['app.nav.homeLabel']
			fs.writeFileSync(tmpEnFile, JSON.stringify(missingEn), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Missing translation keys for locale en[\s\S]*app\.nav\.homeLabel/)

			// 2. en.json の余剰キー
			const extraEn = { ...enCatalog, 'unknown.extra.key': 'extra' }
			fs.writeFileSync(tmpEnFile, JSON.stringify(extraEn), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Extra translation keys for locale en[\s\S]*unknown\.extra\.key/)

			// 3. en.json の変数欠落 ({botName})
			const missingArgEn = { ...enCatalog, 'channel.timeline.dm.introText': 'Direct message history.' }
			fs.writeFileSync(tmpEnFile, JSON.stringify(missingArgEn), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/structurally different[\s\S]*channel\.timeline\.dm\.introText/)

			// 4. en.json の ICU 構文不備
			const brokenIcuEn = { ...enCatalog, 'common.repliesCount': '{count, plural, broken' }
			fs.writeFileSync(tmpEnFile, JSON.stringify(brokenIcuEn), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Invalid ICU syntax for key "common\.repliesCount"/)

			// 5. en.json の空文字
			const emptyEn = { ...enCatalog, 'app.nav.homeLabel': '   ' }
			fs.writeFileSync(tmpEnFile, JSON.stringify(emptyEn), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/\[en\.json\] Empty or non-string message for key "app\.nav\.homeLabel"/)

			// 6. ja.json のキー欠落 (en.json との差分)
			fs.writeFileSync(tmpEnFile, JSON.stringify(enCatalog), 'utf8')
			const missingJa = { ...jaCatalog }
			delete missingJa['app.nav.homeLabel']
			fs.writeFileSync(tmpJaFile, JSON.stringify(missingJa), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Extra translation keys for locale en[\s\S]*app\.nav\.homeLabel/)

			// 7. ja.json の未使用キー (コードに文字列リテラルが現れない)
			const extraJa = { ...jaCatalog, 'unknown.extra.key': '余分' }
			fs.writeFileSync(tmpJaFile, JSON.stringify(extraJa), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Unused keys in ja\.json \(not found in code\): unknown\.extra\.key/)

			// 8. コメント中にだけ現れるキーも未使用として検出し、生成物が古い場合はエラーにする
			const tmpSrcDir = path.join(tmpDir, 'src')
			const tmpI18nDir = path.join(tmpSrcDir, 'i18n')
			const tmpLocalesDir = path.join(tmpI18nDir, 'locales')
			const tmpGeneratedDir = path.join(tmpI18nDir, 'generated')
			const tmpGeneratedFile = path.join(tmpGeneratedDir, 'messageArgs.ts')
			fs.mkdirSync(path.join(tmpSrcDir, 'pages'), { recursive: true })
			fs.mkdirSync(tmpLocalesDir, { recursive: true })
			fs.mkdirSync(tmpGeneratedDir, { recursive: true })
			fs.writeFileSync(
				path.join(tmpLocalesDir, 'ja.json'),
				JSON.stringify({ 'alerts.title': 'アラート', 'common.unused': '未使用' }),
				'utf8'
			)
			fs.writeFileSync(
				path.join(tmpLocalesDir, 'en.json'),
				JSON.stringify({ 'alerts.title': 'Alerts', 'common.unused': 'Unused' }),
				'utf8'
			)
			fs.writeFileSync(
				path.join(tmpSrcDir, 'pages/AlertsPage.tsx'),
				"// 'common.unused'\nexport const x = 'alerts.title'\n",
				'utf8'
			)
			expect(() =>
				verifyTranslations({
					localesDir: tmpLocalesDir,
					srcDir: tmpSrcDir,
					i18nDir: tmpI18nDir,
					generatedDir: tmpGeneratedDir,
					generatedTypesFile: tmpGeneratedFile,
					supportedLocales: ['ja', 'en'],
					sourceLocale: 'ja',
					checkForbiddenApis: true
				})
			).toThrow(/Unused keys in ja\.json \(not found in code\): common\.unused/)

			// 未使用キーを消しても、生成物が無ければ i18n:types を促す
			fs.writeFileSync(path.join(tmpLocalesDir, 'ja.json'), JSON.stringify({ 'alerts.title': 'アラート' }), 'utf8')
			fs.writeFileSync(path.join(tmpLocalesDir, 'en.json'), JSON.stringify({ 'alerts.title': 'Alerts' }), 'utf8')
			expect(() =>
				verifyTranslations({
					localesDir: tmpLocalesDir,
					srcDir: tmpSrcDir,
					i18nDir: tmpI18nDir,
					generatedDir: tmpGeneratedDir,
					generatedTypesFile: tmpGeneratedFile,
					supportedLocales: ['ja', 'en'],
					sourceLocale: 'ja',
					checkForbiddenApis: true
				})
			).toThrow(/bun run i18n:types/)

			// 古い生成物でも同様
			fs.writeFileSync(tmpGeneratedFile, 'export type MessageArgs = {}\n', 'utf8')
			expect(() =>
				verifyTranslations({
					localesDir: tmpLocalesDir,
					srcDir: tmpSrcDir,
					i18nDir: tmpI18nDir,
					generatedDir: tmpGeneratedDir,
					generatedTypesFile: tmpGeneratedFile,
					supportedLocales: ['ja', 'en'],
					sourceLocale: 'ja',
					checkForbiddenApis: true
				})
			).toThrow(/bun run i18n:types/)

			// 正しい生成物を書けば通り、その後 src/i18n 外で禁止 API を使うと落ちる
			fs.writeFileSync(
				tmpGeneratedFile,
				generateMessageArgsSource({ catalog: { 'alerts.title': 'アラート' } }),
				'utf8'
			)
			expect(
				verifyTranslations({
					localesDir: tmpLocalesDir,
					srcDir: tmpSrcDir,
					i18nDir: tmpI18nDir,
					generatedDir: tmpGeneratedDir,
					generatedTypesFile: tmpGeneratedFile,
					supportedLocales: ['ja', 'en'],
					sourceLocale: 'ja',
					checkForbiddenApis: true
				}).count
			).toBe(1)

			// カスタム命名規則 (keyNamingRules: null) を渡せば単一アプリ用の任意キー形式も検証できる
			const tmpSingleDir = path.join(tmpDir, 'single')
			const tmpSingleSrcDir = path.join(tmpSingleDir, 'src')
			const tmpSingleI18nDir = path.join(tmpSingleSrcDir, 'i18n')
			const tmpSingleLocalesDir = path.join(tmpSingleI18nDir, 'locales')
			const tmpSingleGeneratedDir = path.join(tmpSingleI18nDir, 'generated')
			const tmpSingleGeneratedFile = path.join(tmpSingleGeneratedDir, 'messageArgs.ts')
			fs.mkdirSync(path.join(tmpSingleSrcDir, 'pages'), { recursive: true })
			fs.mkdirSync(tmpSingleLocalesDir, { recursive: true })
			fs.mkdirSync(tmpSingleGeneratedDir, { recursive: true })
			fs.writeFileSync(path.join(tmpSingleLocalesDir, 'ja.json'), JSON.stringify({ single_key: '単一' }), 'utf8')
			fs.writeFileSync(path.join(tmpSingleSrcDir, 'pages/App.tsx'), "export const x = 'single_key'\n", 'utf8')
			fs.writeFileSync(
				tmpSingleGeneratedFile,
				generateMessageArgsSource({ catalog: { single_key: '単一' } }),
				'utf8'
			)
			expect(
				verifyTranslations({
					localesDir: tmpSingleLocalesDir,
					srcDir: tmpSingleSrcDir,
					i18nDir: tmpSingleI18nDir,
					generatedDir: tmpSingleGeneratedDir,
					generatedTypesFile: tmpSingleGeneratedFile,
					supportedLocales: ['ja'],
					sourceLocale: 'ja',
					keyNamingRules: null,
					checkForbiddenApis: true
				}).count
			).toBe(1)

			// 禁止 API チェックの確認
			fs.writeFileSync(
				path.join(tmpSrcDir, 'pages/AlertsPage.tsx'),
				"import { defineMessages } from 'react-intl'\nexport const x = 'alerts.title'\nconst m = defineMessages({})\n",
				'utf8'
			)
			expect(() =>
				verifyTranslations({
					localesDir: tmpLocalesDir,
					srcDir: tmpSrcDir,
					i18nDir: tmpI18nDir,
					generatedDir: tmpGeneratedDir,
					generatedTypesFile: tmpGeneratedFile,
					supportedLocales: ['ja', 'en'],
					sourceLocale: 'ja',
					checkForbiddenApis: true
				})
			).toThrow(/Forbidden direct react-intl message API usage outside src\/i18n[\s\S]*defineMessages/)

			// 9. ja.json の ICU 構文不備・空文字
			const brokenIcuJa = { ...jaCatalog, 'common.repliesCount': '{count, plural, broken' }
			fs.writeFileSync(tmpJaFile, JSON.stringify(brokenIcuJa), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/\[ja\.json\] Invalid ICU syntax for key "common\.repliesCount"/)

			const emptyJa = { ...jaCatalog, 'app.nav.homeLabel': '' }
			fs.writeFileSync(tmpJaFile, JSON.stringify(emptyJa), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/\[ja\.json\] Empty or non-string message for key "app\.nav\.homeLabel"/)

			// 10. supportedLocales にある言語のカタログファイル欠落 (en / ja)
			fs.writeFileSync(tmpJaFile, JSON.stringify(jaCatalog), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Missing translation catalog for supported locale "en"/)

			expect(() =>
				verifyTranslations({ catalogFiles: [tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/Missing translation catalog for supported locale "ja"/)

			// 11. キーの辞書順違反 (集合・構造は一致しているが並び順が崩れている)
			const reverseObject = (obj: Record<string, string>) => {
				const entries = Object.entries(obj)
				const [first, second, ...rest] = entries
				return Object.fromEntries([second, first, ...rest])
			}
			fs.writeFileSync(tmpJaFile, JSON.stringify(reverseObject(jaCatalog)), 'utf8')
			fs.writeFileSync(tmpEnFile, JSON.stringify(enCatalog), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/\[ja\.json\] Keys must be sorted in lexicographical order/)

			fs.writeFileSync(tmpJaFile, JSON.stringify(jaCatalog), 'utf8')
			fs.writeFileSync(tmpEnFile, JSON.stringify(reverseObject(enCatalog)), 'utf8')
			expect(() =>
				verifyTranslations({ catalogFiles: [tmpJaFile, tmpEnFile], supportedLocales: ['ja', 'en'] })
			).toThrow(/\[en\.json\] Keys must be sorted in lexicographical order/)

			// 12. キー命名規則の検査 (2〜4 階層外、lowerCamel 違反、役割語彙違反をすべて列挙し、横断名前空間の特例を許す)
			const sortObject = (obj: Record<string, string>) =>
				Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

			const validCustomCatalog = sortObject({
				...jaCatalog,
				'common.customThing': '共通',
				'error.custom.code': 'エラー',
				'locale.name.fr': 'フランス語',
				'ui.customAction': '操作'
			})
			const validCustomEnCatalog = sortObject({
				...enCatalog,
				'common.customThing': 'Common',
				'error.custom.code': 'Error',
				'locale.name.fr': 'French',
				'ui.customAction': 'Action'
			})
			fs.writeFileSync(tmpJaFile, JSON.stringify(validCustomCatalog), 'utf8')
			fs.writeFileSync(tmpEnFile, JSON.stringify(validCustomEnCatalog), 'utf8')
			expect(
				verifyTranslations({
					catalogFiles: [tmpJaFile, tmpEnFile],
					supportedLocales: ['ja', 'en'],
					usedStringLiterals: new Set(Object.keys(validCustomCatalog))
				}).count
			).toBe(Object.keys(validCustomCatalog).length)

			const invalidNameKeys: Record<string, string> = {
				common: '1階層',
				'common.a.b.c.d': '5階層',
				'common.snake_case': 'スネーク',
				'settings.Upper.title': 'アッパー',
				'settings.a.b.c.title': '5階層',
				'settings.account.name': '語彙無し',
				'settings.context': '役割大文字無し',
				title: '1階層'
			}
			const invalidJaCatalog = sortObject({ ...jaCatalog, ...invalidNameKeys })
			const invalidEnCatalog = sortObject({ ...enCatalog, ...invalidNameKeys })
			fs.writeFileSync(tmpJaFile, JSON.stringify(invalidJaCatalog), 'utf8')
			fs.writeFileSync(tmpEnFile, JSON.stringify(invalidEnCatalog), 'utf8')
			let thrownMessage = ''
			try {
				verifyTranslations({
					catalogFiles: [tmpJaFile, tmpEnFile],
					supportedLocales: ['ja', 'en'],
					usedStringLiterals: new Set(Object.keys(invalidJaCatalog))
				})
			} catch (err) {
				thrownMessage = err instanceof Error ? err.message : String(err)
			}
			expect(thrownMessage).toMatch(/\[ja\.json\] Invalid i18n key name\(s\):/)
			const reportedKeys = thrownMessage.replace(/^.*Invalid i18n key name\(s\):\s*/, '').split(', ')
			expect(reportedKeys.sort()).toEqual(Object.keys(invalidNameKeys).sort())
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true })
		}
	})
})
