import { Page } from '@nuage/ui'
import { defineMessages, useIntl } from 'react-intl'
import ThreadFeedList from '../components/ThreadFeedList'
import { useNotifications } from '../hooks/useNotifications'
import { formatAppError } from '../i18n/errors'
import { commonMessages, navMessages } from '../i18n/messages'
import { threadPath } from '../routes/paths'

const messages = defineMessages({
	empty: {
		id: 'notifications.empty'
	}
})

export default function NotificationsPage() {
	const intl = useIntl()
	const { items, loading, error, reload } = useNotifications()
	const initialLoading = loading && items === null

	return (
		<Page
			title={intl.formatMessage(navMessages.notifications)}
			loading={initialLoading}
			loadingMessage={intl.formatMessage(commonMessages.loading)}
		>
			<ThreadFeedList
				items={items}
				loading={loading}
				error={formatAppError(intl, error)}
				emptyText={intl.formatMessage(messages.empty)}
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/notifications', channelId, ts)}
			/>
		</Page>
	)
}
