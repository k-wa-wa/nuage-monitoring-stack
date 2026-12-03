import type { Reaction } from '../types/chat'
import { reactionEmoji } from '../utils/emoji'

interface MessageReactionsProps {
	reactions?: Reaction[]
}

// メッセージに付いたリアクションを、絵文字と人数で並べる (表示だけで、画面からは付け外ししない)
export default function MessageReactions({ reactions }: MessageReactionsProps) {
	if (!reactions || reactions.length === 0) return null
	return (
		<ul className="msg-reactions" aria-label="リアクション">
			{reactions.map((r) => (
				<li key={r.name} className="msg-reaction" title={`:${r.name}:`} aria-label={`${r.name} ${r.count} 人`}>
					<span className="msg-reaction-emoji" aria-hidden="true">
						{reactionEmoji(r.name)}
					</span>
					<span className="msg-reaction-count" aria-hidden="true">
						{r.count}
					</span>
				</li>
			))}
		</ul>
	)
}
