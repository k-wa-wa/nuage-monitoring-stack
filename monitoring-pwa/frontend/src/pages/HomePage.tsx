import { Page } from '@nuage/ui'
import BotStatusList from '../components/BotStatusList'
import ChannelNav from '../components/ChannelNav'
import { useChannelSearch } from '../hooks/useChannelSearch'
import { channelPath, threadPath } from '../routes/paths'
import { useChatState } from '../state/chatStore'

/** スマホのホームタブ (チャンネルと DM の一覧) である。 */
export default function HomePage() {
	const bots = useChatState((s) => s.bots)
	const channels = useChatState((s) => s.channels)
	const bootstrapLoaded = useChatState((s) => s.bootstrapLoaded)
	const search = useChannelSearch()

	return (
		<Page
			title={<span className="app-title-tap">Nuage Notify</span>}
			subtitle={bots.length > 0 ? <BotStatusList bots={bots} /> : undefined}
		>
			<ChannelNav
				channels={channels}
				bots={bots}
				channelsLoading={!bootstrapLoaded}
				query={search.query}
				onQueryChange={search.setQuery}
				searchResults={search.results}
				searching={search.searching}
				searchError={search.error}
				channelLinkFor={(id) => channelPath('/tabs/home', id)}
				threadLinkFor={(cid, ts) => threadPath('/tabs/home', cid, ts)}
			/>
		</Page>
	)
}
