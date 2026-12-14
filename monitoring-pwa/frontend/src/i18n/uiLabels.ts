import type { NuageUILabels } from '@nuage/ui'
import type { IntlShape } from 'react-intl'
import { commonMessages, uiMessages } from './messages'

export function createNuageUILabels(intl: IntlShape): NuageUILabels {
	return {
		back: intl.formatMessage(uiMessages.back),
		close: intl.formatMessage(uiMessages.close),
		loading: intl.formatMessage(commonMessages.loading),
		search: intl.formatMessage(uiMessages.search),
		clear: intl.formatMessage(uiMessages.clear),
		tabs: intl.formatMessage(uiMessages.tabs),
		resizeAside: intl.formatMessage(uiMessages.resizeAside),
		badgeCount: (count) => intl.formatMessage(uiMessages.badgeCount, { count })
	}
}
