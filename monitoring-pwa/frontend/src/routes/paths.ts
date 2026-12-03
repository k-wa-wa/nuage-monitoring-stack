import { usePageLocation } from '@nuage/ui/router'

// チャンネル・スレッドは各タブの中に積む (タブごとに履歴を持つ)。
// PC・タブレットの横並びでも同じ URL を使う。
export type TabBase = '/tabs/home' | '/tabs/alerts' | '/tabs/notifications'

/** この画面が属するタブ (ホーム・アラート・通知) */
export function useTabBase(): TabBase {
	const { pathname } = usePageLocation()
	if (pathname.startsWith('/tabs/alerts')) return '/tabs/alerts'
	if (pathname.startsWith('/tabs/notifications')) return '/tabs/notifications'
	return '/tabs/home'
}

export const channelPath = (base: TabBase, channelId: string) =>
	`${base}/channels/${encodeURIComponent(channelId)}`

export const threadPath = (base: TabBase, channelId: string, ts: string) =>
	`${channelPath(base, channelId)}/threads/${encodeURIComponent(ts)}`

/** 直接開いた URL から戻る先 (スレッド → チャンネル → タブのいちばん下) */
export function parentPath(pathname: string): string | null {
	const thread = pathname.match(/^(\/tabs\/(?:home|alerts|notifications))\/channels\/([^/]+)\/threads\/[^/]+$/)
	if (thread) {
		return thread[1] === '/tabs/home' ? `${thread[1]}/channels/${thread[2]}` : thread[1]
	}
	const channel = pathname.match(/^(\/tabs\/(?:home|alerts|notifications))\/channels\/[^/]+$/)
	if (channel) return channel[1]
	return null
}
