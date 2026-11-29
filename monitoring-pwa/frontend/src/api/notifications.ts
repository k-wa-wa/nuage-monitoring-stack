import type { NotificationsResponse } from '../types/chat'
import { ApiError, apiFetch } from './client'

/** 通知一覧を取得する。 */
export async function fetchNotifications(limit = 100, signal?: AbortSignal): Promise<NotificationsResponse> {
	const res = await apiFetch(`/api/notifications?limit=${limit}`, { signal })
	if (!res) throw new ApiError(401, '認証が切れた。')
	if (!res.ok) throw new ApiError(res.status)
	return (await res.json()) as NotificationsResponse
}
