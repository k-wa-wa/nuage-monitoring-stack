import { Page } from '@nuage/ui'
import ThreadFeedList from '../components/ThreadFeedList'
import { useNotifications } from '../hooks/useNotifications'
import { threadPath } from '../routes/paths'

export default function NotificationsPage() {
	const { items, loading, error, reload } = useNotifications()
	const initialLoading = loading && items === null

	return (
		<Page title="通知" loading={initialLoading} loadingMessage="通知を読み込んでいる…">
			<ThreadFeedList
				items={items}
				loading={loading}
				error={error}
				emptyText="通知はまだない。"
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/notifications', channelId, ts)}
			/>
		</Page>
	)
}
