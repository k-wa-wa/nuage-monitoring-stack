import { ArrowDown } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'

const messages = defineMessages({
	newMessages: {
		id: 'message.newMessages',
		defaultMessage: '新着あり'
	}
})

// 上を読んでいる間に新着が来た時に出す「新着あり」ボタンである。
export default function NewMessagesButton({ visible, onClick }: { visible: boolean; onClick: () => void }) {
	const intl = useIntl()
	if (!visible) return null
	return (
		<div className="new-messages-anchor">
			<button type="button" className="new-messages-btn nui-pressable" onClick={onClick}>
				<ArrowDown size={14} aria-hidden="true" />
				{intl.formatMessage(messages.newMessages)}
			</button>
		</div>
	)
}
