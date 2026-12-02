import { useLayoutEffect, type ReactNode } from 'react'
import { IntlProvider } from 'react-intl'
import { DEFAULT_LOCALE, type Locale } from '../types/i18n'
import { syncDocumentLang } from '../utils/locale'
import { getMessages } from './catalogs'

interface I18nProviderProps {
	locale: Locale
	children: ReactNode
}

export function I18nProvider({ locale, children }: I18nProviderProps) {
	useLayoutEffect(() => {
		syncDocumentLang(locale)
	}, [locale])

	return (
		<IntlProvider locale={locale} defaultLocale={DEFAULT_LOCALE} messages={getMessages(locale)}>
			{children}
		</IntlProvider>
	)
}
