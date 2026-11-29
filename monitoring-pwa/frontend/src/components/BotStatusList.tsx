import type { BotInfo } from '../types/chat'

/** 登録されている bot 一覧のオンライン状態を表示する（0 件時は何も描画しない）。 */
export default function BotStatusList({ bots }: { bots: BotInfo[] }) {
	if (bots.length === 0) return null
	return (
		<span className="bot-status-list">
			{bots.map((b) => (
				<span key={b.user_id} className="bot-status-line">
					<span className="status-dot" data-online={b.online ? 'true' : 'false'} />
					{b.display_name || b.name}: {b.online ? 'オンライン' : 'オフライン'}
				</span>
			))}
		</span>
	)
}
