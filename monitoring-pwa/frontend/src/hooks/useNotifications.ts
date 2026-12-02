import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import { fetchNotifications } from '../api/notifications'
import { useChatState } from '../state/chatStore'
import type { FeedItem } from '../types/chat'
import type { AppError } from '../types/i18n'

/** 通知一覧の取得・エラー再試行を管理する。 */
export function useNotifications() {
	const notificationsVersion = useChatState((s) => s.notificationsVersion)
	const [items, setItems] = useState<FeedItem[] | null>(null)
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<AppError | null>(null)
	const [reloadToken, setReloadToken] = useState(0)

	const reload = useCallback(() => {
		setLoading(true)
		setError(null)
		setReloadToken((n) => n + 1)
	}, [])

	useEffect(() => {
		const controller = new AbortController()
		fetchNotifications(100, controller.signal)
			.then((data) => {
				if (controller.signal.aborted) return
				setItems(data.items)
				setError(null)
				setLoading(false)
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return
				console.error('Failed to fetch notifications:', err)
				setError({
					code: 'notifications.load_failed',
					status: err instanceof ApiError ? err.status : undefined
				})
				setLoading(false)
			})
		return () => controller.abort()
	}, [notificationsVersion, reloadToken])

	return {
		items,
		loading,
		error,
		reload
	}
}
