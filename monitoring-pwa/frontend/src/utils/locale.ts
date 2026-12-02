import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from '../types/i18n'

const SUPPORTED_CODES = new Set<string>(SUPPORTED_LOCALES.map((item) => item.code))

export function isSupportedLocale(value: unknown): value is Locale {
	return typeof value === 'string' && SUPPORTED_CODES.has(value)
}

export function normalizeLocaleTag(tag: string): string {
	return tag.trim().replace(/_/g, '-').toLowerCase()
}

/**
 * BCP 47 言語タグ（例: en-US, ja-JP）を対応ロケールへ照合する。
 * 完全一致を優先し、次に前方サブタグ（en-US -> en）を照合する。
 */
export function matchSupportedLocale(tag: string): Locale | null {
	const normalized = normalizeLocaleTag(tag)
	if (!normalized) return null

	for (const entry of SUPPORTED_LOCALES) {
		if (normalizeLocaleTag(entry.code) === normalized) {
			return entry.code
		}
	}

	const primary = normalized.split('-')[0]
	if (!primary) return null
	for (const entry of SUPPORTED_LOCALES) {
		if (normalizeLocaleTag(entry.code) === primary) {
			return entry.code
		}
	}

	return null
}

function defaultNavigatorLanguages(): readonly string[] {
	if (typeof navigator === 'undefined') return []
	if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
		return navigator.languages
	}
	return navigator.language ? [navigator.language] : []
}

/** ブラウザーの優先言語のうち対応する最初の言語を返す。 */
export function detectBrowserLocale(languages: readonly string[] = defaultNavigatorLanguages()): Locale | null {
	for (const raw of languages) {
		if (typeof raw !== 'string') continue
		const matched = matchSupportedLocale(raw)
		if (matched) return matched
	}
	return null
}

/**
 * 保存済み設定 → ブラウザーの優先言語 → 既定言語（日本語）の順で適用ロケールを決める。
 */
export function resolveLocale(
	storedLocale: unknown,
	browserLanguages?: readonly string[]
): Locale {
	if (isSupportedLocale(storedLocale)) {
		return storedLocale
	}
	return detectBrowserLocale(browserLanguages) ?? DEFAULT_LOCALE
}

export function syncDocumentLang(locale: Locale): void {
	if (typeof document !== 'undefined' && document.documentElement.lang !== locale) {
		document.documentElement.lang = locale
	}
}
