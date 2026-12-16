import { useCallback, useEffect, useState } from 'react'
import { API_BASE } from '../api/client'
import {
	getCurrentSubscription,
	sendTestNotify,
	subscribePush,
	syncExistingPushSubscription,
	toPushAppError,
	unsubscribePush,
	type TestNotifyPayload
} from '../api/push'
import type { AppError } from '../types/i18n'
import { isPushSupported } from '../utils/pushSupport'

export type PushToastEvent =
	| { kind: 'subscribed' }
	| { kind: 'unsubscribed' }
	| { kind: 'test_sent' }
	| { kind: 'error'; error: AppError }

export interface PushLogEntry {
	timestamp: number
	error: AppError
}

const NOOP_LOG = () => {}

/** Web Push 購読の確認・切り替え・テスト送信を管理する。 */
export function usePushSettings(onEvent: (event: PushToastEvent) => void) {
	const pushSupported = isPushSupported()
	const [subscribed, setSubscribed] = useState(false)
	const [checking, setChecking] = useState(pushSupported)
	const [busy, setBusy] = useState(false)
	const [sendingTest, setSendingTest] = useState(false)
	const [logEntries, setLogEntries] = useState<PushLogEntry[]>([])

	const appendLogEntry = useCallback((error: AppError) => {
		setLogEntries((prev) => [{ timestamp: Date.now(), error }, ...prev].slice(0, 50))
	}, [])

	useEffect(() => {
		if (!pushSupported) return
		let cancelled = false
		getCurrentSubscription()
			.then((sub) => {
				if (cancelled) return
				setSubscribed(Boolean(sub))
				setChecking(false)
				// 購読状態を確定させてから裏でサーバー同期を行う (同期遅延で Toggle をブロックしない)
				if (sub) void syncExistingPushSubscription(API_BASE, sub, NOOP_LOG, undefined, appendLogEntry)
			})
			.catch((err: unknown) => {
				if (cancelled) return
				const detail = err instanceof Error ? err.message : String(err)
				appendLogEntry({ code: 'push.check_failed', detail })
				setChecking(false)
			})
		return () => {
			cancelled = true
		}
	}, [appendLogEntry, pushSupported])

	const togglePush = useCallback(
		async (enable: boolean) => {
			if (checking || busy) return
			setBusy(true)
			try {
				if (enable) {
					await subscribePush()
					setSubscribed(true)
					onEvent({ kind: 'subscribed' })
				} else {
					await unsubscribePush()
					setSubscribed(false)
					onEvent({ kind: 'unsubscribed' })
				}
			} catch (err: unknown) {
				const error = toPushAppError(err)
				appendLogEntry(error)
				onEvent({ kind: 'error', error })
			} finally {
				setBusy(false)
			}
		},
		[appendLogEntry, busy, checking, onEvent]
	)

	const sendTest = useCallback(async (payload: TestNotifyPayload) => {
		if (sendingTest) return
		setSendingTest(true)
		try {
			await sendTestNotify(payload)
			onEvent({ kind: 'test_sent' })
		} catch (err: unknown) {
			const error = toPushAppError(err)
			appendLogEntry(error)
			onEvent({ kind: 'error', error })
		} finally {
			setSendingTest(false)
		}
	}, [appendLogEntry, onEvent, sendingTest])

	return {
		pushSupported,
		subscribed,
		checking,
		busy,
		sendingTest,
		logEntries,
		togglePush,
		sendTest
	}
}
