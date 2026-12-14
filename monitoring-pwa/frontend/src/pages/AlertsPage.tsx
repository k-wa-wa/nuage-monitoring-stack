import { Page, Segmented } from '@nuage/ui'
import { defineMessages, useIntl } from 'react-intl'
import ThreadFeedList from '../components/ThreadFeedList'
import { useAlerts } from '../hooks/useAlerts'
import { formatAppError } from '../i18n/errors'
import { threadPath } from '../routes/paths'
import type { AlertFilter } from '../types/chat'

const messages = defineMessages<{
	title: {}
	loading: {}
	filterLabel: {}
	filterAll: {}
	filterFiring: {}
	filterFiringWithCount: { count: number }
	filterResolved: {}
}>({
	title: {
		id: 'alerts.title'
	},
	loading: {
		id: 'alerts.loading'
	},
	filterLabel: {
		id: 'alerts.filterLabel'
	},
	filterAll: {
		id: 'alerts.filter.all'
	},
	filterFiring: {
		id: 'alerts.filter.firing'
	},
	filterFiringWithCount: {
		id: 'alerts.filter.firingWithCount'
	},
	filterResolved: {
		id: 'alerts.filter.resolved'
	}
})

const emptyMessages = defineMessages<Record<AlertFilter, {}>>({
	all: {
		id: 'alerts.empty.all'
	},
	firing: {
		id: 'alerts.empty.firing'
	},
	resolved: {
		id: 'alerts.empty.resolved'
	}
})

export default function AlertsPage() {
	const intl = useIntl()
	const { items, firingCount, filter, setFilter, loading, error, reload } = useAlerts()
	const initialLoading = loading && items === null

	return (
		<Page
			title={intl.formatMessage(messages.title)}
			loading={initialLoading}
			loadingMessage={intl.formatMessage(messages.loading)}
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
									: intl.formatMessage(messages.filterFiring)
						},
						{ value: 'resolved', label: intl.formatMessage(messages.filterResolved) }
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
