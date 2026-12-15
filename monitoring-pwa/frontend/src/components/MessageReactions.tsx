import { useT } from '../i18n/useT'
import type { Reaction } from '../types/chat'
import { reactionEmoji } from '../utils/emoji'

interface MessageReactionsProps {
	reactions?: Reaction[]
}

// メッセージに付いたリアクションを、絵文字と人数で並べる (表示だけで、画面からは付け外ししない)
export default function MessageReactions({ reactions }: MessageReactionsProps) {
	const t = useT()
	if (!reactions || reactions.length === 0) return null
	return (
		<ul className="msg-reactions" aria-label={t('message.reactions.ariaLabel')}>
			{reactions.map((r) => (
				<li
					key={r.name}
					className="msg-reaction"
					title={`:${r.name}:`}
					aria-label={t('message.reactions.itemAriaLabel', { name: r.name, count: r.count })}
				>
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
