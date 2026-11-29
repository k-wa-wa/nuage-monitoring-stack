import { useCallback, useEffect, useState } from 'react'
import { fetchAlerts } from '../api/alerts'
import { useChatState } from '../state/chatStore'
import type { AlertFilter, FeedItem } from '../types/chat'

/** アラート一覧の取得・絞り込み・エラー再試行を管理する。 */
export function useAlerts() {
	const alertsVersion = useChatState((s) => s.alertsVersion)
	const [items, setItems] = useState<FeedItem[] | null>(null)
	const [firingCount, setFiringCount] = useState(0)
	const [filter, setFilter] = useState<AlertFilter>('all')
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<string | null>(null)
	const [reloadToken, setReloadToken] = useState(0)

	const changeFilter = useCallback((next: AlertFilter) => {
		setFilter(next)
		setItems(null)
		setLoading(true)
		setError(null)
	}, [])

	const reload = useCallback(() => {
		setLoading(true)
		setError(null)
		setReloadToken((n) => n + 1)
	}, [])

	useEffect(() => {
		const controller = new AbortController()
		fetchAlerts(filter, 100, controller.signal)
			.then((data) => {
				if (controller.signal.aborted) return
				setItems(data.items)
				setFiringCount(data.firing_count)
				setError(null)
				setLoading(false)
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return
				console.error('Failed to fetch alerts:', err)
				setError('アラートを読み込めなかった。')
				setLoading(false)
			})
		return () => controller.abort()
	}, [filter, alertsVersion, reloadToken])

	return {
		items,
		firingCount,
		filter,
		setFilter: changeFilter,
		loading,
		error,
		reload
	}
}
