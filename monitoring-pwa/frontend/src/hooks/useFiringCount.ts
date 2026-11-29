import { useEffect, useState } from 'react'
import { fetchFiringCount } from '../api/alerts'
import { useChatState } from '../state/chatStore'

/** 発生中のアラート件数 (タブ・サイドバーのバッジ用) を購読する。 */
export function useFiringCount(): number {
	const alertsVersion = useChatState((s) => s.alertsVersion)
	const [count, setCount] = useState(0)

	useEffect(() => {
		const controller = new AbortController()
		fetchFiringCount(controller.signal)
			.then((next) => {
				if (!controller.signal.aborted && next !== null) {
					setCount(next)
				}
			})
			.catch(() => {})
		return () => controller.abort()
	}, [alertsVersion])

	return count
}
