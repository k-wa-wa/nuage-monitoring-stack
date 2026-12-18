import ListPage from '../components/ListPage'
import ThreadFeedList from '../components/ThreadFeedList'
import { useNotifications } from '../hooks/useNotifications'
import { formatAppError } from '../i18n/errors'
import { useT } from '../i18n/useT'
import { threadPath } from '../routes/paths'

export default function NotificationsPage() {
	const t = useT()
	const { items, loading, error, reload } = useNotifications()
	const initialLoading = loading && items === null

	return (
		<ListPage
			items={items}
			title={t('notifications.title')}
			loading={initialLoading}
			loadingMessage={t('common.loading')}
		>
			<ThreadFeedList
				items={items}
				loading={loading}
				error={formatAppError(t, error)}
				emptyText={t('notifications.empty')}
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/notifications', channelId, ts)}
			/>
		</ListPage>
	)
}
