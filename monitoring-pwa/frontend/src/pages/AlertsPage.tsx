import { Page, Segmented } from '@nuage/ui'
import ThreadFeedList from '../components/ThreadFeedList'
import { useAlerts } from '../hooks/useAlerts'
import { threadPath } from '../routes/paths'
import type { AlertFilter } from '../types/chat'

const EMPTY_TEXT: Record<AlertFilter, string> = {
	all: 'アラートはまだない。',
	firing: '発生中のアラートはない。',
	resolved: '解決済みのアラートはない。'
}

export default function AlertsPage() {
	const { items, firingCount, filter, setFilter, loading, error, reload } = useAlerts()
	const initialLoading = loading && items === null

	return (
		<Page
			title="アラート"
			loading={initialLoading}
			loadingMessage="アラートを読み込んでいる…"
			headerExtra={
				<Segmented
					label="アラートの絞り込み"
					value={filter}
					onChange={setFilter}
					options={[
						{ value: 'all', label: 'すべて' },
						{ value: 'firing', label: `発生中${firingCount > 0 ? ` ${firingCount}` : ''}` },
						{ value: 'resolved', label: '解決済み' }
					]}
				/>
			}
		>
			<ThreadFeedList
				items={items}
				loading={loading}
				error={error}
				emptyText={EMPTY_TEXT[filter]}
				onReload={reload}
				linkFor={(channelId, ts) => threadPath('/tabs/alerts', channelId, ts)}
			/>
		</Page>
	)
}
