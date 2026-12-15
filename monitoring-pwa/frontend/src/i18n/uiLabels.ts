import type { NuageUILabels } from '@nuage/ui'
import type { TFunction } from './t'

export function createNuageUILabels(t: TFunction): NuageUILabels {
	return {
		back: t('ui.back'),
		close: t('ui.close'),
		loading: t('common.loading'),
		search: t('ui.search'),
		clear: t('ui.clear'),
		tabs: t('ui.tabs'),
		resizeAside: t('ui.resizeAside'),
		badgeCount: (count) => t('ui.badgeCount', { count })
	}
}
