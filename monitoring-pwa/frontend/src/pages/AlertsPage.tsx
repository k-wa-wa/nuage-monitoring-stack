import { Page, Segmented } from '@nuage/ui'
import { defineMessages, useIntl } from 'react-intl'
import ThreadFeedList from '../components/ThreadFeedList'
import { useAlerts } from '../hooks/useAlerts'
import { formatAppError } from '../i18n/errors'
import { commonMessages, navMessages } from '../i18n/messages'
import { threadPath } from '../routes/paths'
import type { AlertFilter } from '../types/chat'

const messages = defineMessages<{
	filterLabel: {}
	filterAll: {}
	filterFiringWithCount: { count: number }
}>({
	filterLabel: {
		id: 'alerts.filter.ariaLabel'
	},
	filterAll: {
		id: 'alerts.filter.all.label'
	},
	filterFiringWithCount: {
		id: 'alerts.filter.firing.countLabel'
	}
})

const emptyMessages = defineMessages<Record<AlertFilter, {}>>({
	all: {
		id: 'alerts.filter.all.empty'
	},
	firing: {
		id: 'alerts.filter.firing.empty'
	},
	resolved: {
		id: 'alerts.filter.resolved.empty'
	}
})

export default function AlertsPage() {
	const intl = useIntl()
	const { items, firingCount, filter, setFilter, loading, error, reload } = useAlerts()
	const initialLoading = loading && items === null

	return (
		<Page
			title={intl.formatMessage(navMessages.alerts)}
			loading={initialLoading}
			loadingMessage={intl.formatMessage(commonMessages.loading)}
			headerExtra={
				<Segmented
					label={intl.formatMessage(messages.filterLabel)}
					value={filter}
					onChange={setFilter}
					options={[
						{ value: 'all', label: intl.formatMessage(messages.filterAll) },
						{
							value: 'firing',
							label:
								firingCount > 0
									? intl.formatMessage(messages.filterFiringWithCount, { count: firingCount })
									: intl.formatMessage(commonMessages.alertFiring)
						},
						{ value: 'resolved', label: intl.formatMessage(commonMessages.alertResolved) }
					]}
				/>
			}
		>
			<ThreadFeedList
				items={items}
				loading={loading}
				error={formatAppError(intl, error)}
				emptyText={intl.formatMessage(emptyMessages[filter])}
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/alerts', channelId, ts)}
			/>
		</Page>
	)
}
