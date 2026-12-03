import type { Locale } from '../types/i18n'
import enMessages from './locales/en.json'

/**
 * 言語別の翻訳カタログ定義。
 * 日本語 (`ja`) はコード上の defaultMessage を正とするためカタログを持たない。
 * 新しい言語を追加する場合は `SUPPORTED_LOCALES` と対応する JSON を追加してここに登録する。
 */
const LOCALE_CATALOGS: Record<Locale, Record<string, string> | undefined> = {
	ja: undefined,
	en: enMessages
}

export function getMessages(locale: Locale): Record<string, string> | undefined {
	return LOCALE_CATALOGS[locale]
}
