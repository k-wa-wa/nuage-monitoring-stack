import { Segmented } from '@nuage/ui'
import ListPage from '../components/ListPage'
import ThreadFeedList from '../components/ThreadFeedList'
import { useAlerts } from '../hooks/useAlerts'
import { formatAppError } from '../i18n/errors'
import type { MessageId } from '../i18n/t'
import { useT } from '../i18n/useT'
import { threadPath } from '../routes/paths'
import type { AlertFilter } from '../types/chat'

// 動的キー組み立ては nuage-i18n-verify の未使用キー検査で落ちるため、対応表で網羅性を検査して引く。
const ALERT_EMPTY_MESSAGE_IDS = {
	all: 'alerts.filter.all.empty',
	firing: 'alerts.filter.firing.empty',
	resolved: 'alerts.filter.resolved.empty'
} as const satisfies Record<AlertFilter, MessageId>

export default function AlertsPage() {
	const t = useT()
	const { items, firingCount, filter, setFilter, loading, error, reload } = useAlerts()
	const initialLoading = loading && items === null

	return (
		<ListPage
			items={items}
			title={t('alerts.title')}
			loading={initialLoading}
			loadingMessage={t('common.loading')}
			headerExtra={
				<Segmented
					label={t('alerts.filter.ariaLabel')}
					value={filter}
					onChange={setFilter}
					options={[
						{ value: 'all', label: t('alerts.filter.all.label') },
						{
							value: 'firing',
							label:
								firingCount > 0
									? t('alerts.filter.firing.countLabel', { count: firingCount })
									: t('common.alertStatus.firing')
						},
						{ value: 'resolved', label: t('common.alertStatus.resolved') }
					]}
				/>
			}
		>
			<ThreadFeedList
				items={items}
				loading={loading}
				error={formatAppError(t, error)}
				emptyText={t(ALERT_EMPTY_MESSAGE_IDS[filter])}
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/alerts', channelId, ts)}
			/>
		</ListPage>
	)
}
