import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE } from '../api/client'
import {
	getCurrentSubscription,
	sendTestNotify,
	subscribePush,
	syncExistingPushSubscription,
	toPushAppError,
	unsubscribePush
} from '../api/push'
import type { AppError } from '../types/i18n'
import { isPushSupported } from '../utils/pushSupport'

export type PushToastKey = 'subscribed' | 'unsubscribed' | 'test_sent'

export interface PushLogEntry {
	timestamp: number
	error: AppError
}

export interface UsePushSettingsOptions {
	formatToast?: (key: PushToastKey) => string
	formatError?: (error: AppError) => string
	testPayload?: { title: string; body: string }
}

const DEFAULT_TOASTS: Record<PushToastKey, string> = {
	subscribed: '通知を受け取るように登録した。',
	unsubscribed: '通知の登録を解除した。',
	test_sent: 'テスト通知の送信を頼んだ。'
}

function defaultFormatError(error: AppError): string {
	switch (error.code) {
		case 'push.unsupported':
			return 'このブラウザは Web Push に対応していない (iOS はホーム画面に追加して開く必要がある)。'
		case 'push.permission_denied':
			return `通知が許可されなかった: ${error.detail ?? ''}`
		case 'push.vapid_failed':
			return 'VAPID 公開鍵の取得に失敗した。'
		case 'push.subscribe_failed':
			return 'サーバーへの購読登録に失敗した。'
		case 'push.test_failed':
			return `送信要求に失敗した: HTTP ${error.status ?? ''}`
		case 'push.sync_http_error':
			return `購読情報の同期に失敗した: HTTP ${error.status ?? ''}`
		case 'push.sync_network_error':
			return `購読情報の同期に失敗した: ${error.detail ?? ''}`
		case 'push.check_failed':
			return `購読の確認に失敗した: ${error.detail ?? ''}`
		default:
			return error.detail ?? 'エラーが発生した。'
	}
}

/** Web Push 購読の確認・切り替え・テスト送信を管理する。 */
export function usePushSettings(
	onToast: (message: string, tone?: 'success' | 'warn') => void,
	options?: UsePushSettingsOptions
) {
	const pushSupported = isPushSupported()
	const [subscribed, setSubscribed] = useState(false)
	const [checking, setChecking] = useState(pushSupported)
	const [busy, setBusy] = useState(false)
	const [sendingTest, setSendingTest] = useState(false)
	const [logs, setLogs] = useState<string[]>([])
	const [logEntries, setLogEntries] = useState<PushLogEntry[]>([])

	const optionsRef = useRef(options)
	useEffect(() => {
		optionsRef.current = options
	}, [options])

	const log = useCallback((msg: string) => {
		setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 50))
	}, [])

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
				if (sub) void syncExistingPushSubscription(API_BASE, sub, log, undefined, appendLogEntry)
			})
			.catch((err: unknown) => {
				if (cancelled) return
				const detail = err instanceof Error ? err.message : String(err)
				log(`購読の確認に失敗した: ${detail}`)
				appendLogEntry({ code: 'push.check_failed', detail })
				setChecking(false)
			})
		return () => {
			cancelled = true
		}
	}, [appendLogEntry, log, pushSupported])

	const togglePush = useCallback(
		async (enable: boolean) => {
			if (checking || busy) return
			setBusy(true)
			try {
				const formatToast = optionsRef.current?.formatToast ?? ((k: PushToastKey) => DEFAULT_TOASTS[k])
				if (enable) {
					await subscribePush()
					setSubscribed(true)
					onToast(formatToast('subscribed'), 'success')
				} else {
					await unsubscribePush()
					setSubscribed(false)
					onToast(formatToast('unsubscribed'))
				}
			} catch (err: unknown) {
				const appError = toPushAppError(err)
				const message = optionsRef.current?.formatError?.(appError) ?? defaultFormatError(appError)
				log(`エラー: ${message}`)
				appendLogEntry(appError)
				onToast(message, 'warn')
			} finally {
				setBusy(false)
			}
		},
		[appendLogEntry, busy, checking, log, onToast]
	)

	const sendTest = useCallback(async () => {
		if (sendingTest) return
		setSendingTest(true)
		try {
			await sendTestNotify(API_BASE, optionsRef.current?.testPayload)
			const formatToast = optionsRef.current?.formatToast ?? ((k: PushToastKey) => DEFAULT_TOASTS[k])
			onToast(formatToast('test_sent'), 'success')
		} catch (err: unknown) {
			const appError = toPushAppError(err)
			const message = optionsRef.current?.formatError?.(appError) ?? defaultFormatError(appError)
			log(`エラー: ${message}`)
			appendLogEntry(appError)
			onToast(message, 'warn')
		} finally {
			setSendingTest(false)
		}
	}, [appendLogEntry, log, onToast, sendingTest])

	return {
		pushSupported,
		subscribed,
		checking,
		busy,
		sendingTest,
		logs,
		logEntries,
		togglePush,
		sendTest
	}
}
