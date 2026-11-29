import { useMemo } from 'react'
import { botDisplayName, useChatState } from './chatStore'

// チャンネル ID から名前を引く表 (本文中の <#C…> の表示に使う)
export function useChannelsById(): Record<string, string> {
	const channels = useChatState((s) => s.channels)
	return useMemo(() => {
		const map: Record<string, string> = {}
		for (const ch of channels) map[ch.id] = ch.name
		return map
	}, [channels])
}

// bot の user_id から表示名を引く表 (本文中の <@U…> メンションの解決に使う)
export function useBotNamesByUserId(): Record<string, string> {
	const bots = useChatState((s) => s.bots)
	return useMemo(() => {
		const map: Record<string, string> = {}
		for (const b of bots) map[b.user_id] = botDisplayName(b)
		return map
	}, [bots])
}
