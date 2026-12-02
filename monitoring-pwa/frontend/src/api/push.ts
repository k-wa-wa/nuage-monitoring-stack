import type { AppError } from '../types/i18n'
import { isPushSupported, urlBase64ToUint8Array } from '../utils/pushSupport'
import { API_BASE } from './client'

export class PushError extends Error {
	appError: AppError

	constructor(appError: AppError, message: string) {
		super(message)
		this.name = 'PushError'
		this.appError = appError
	}
}

export function toPushAppError(err: unknown): AppError {
	if (err instanceof PushError) return err.appError
	return {
		code: 'push.unknown_error',
		detail: err instanceof Error ? err.message : String(err)
	}
}

// syncExistingPushSubscription はログイン後に既存 Push 購読をバックエンドへ再送信し、
// 現在のログインユーザーに紐づける。
export async function syncExistingPushSubscription(
	apiBase: string,
	sub: PushSubscription | object,
	onLog: (msg: string) => void,
	fetchFn: typeof fetch = fetch,
	onError?: (error: AppError) => void
): Promise<boolean> {
	try {
		const res = await fetchFn(`${apiBase}/api/subscribe`, {
			method: 'POST',
			credentials: 'include',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(sub)
		})
		if (!res.ok) {
			onLog(`購読情報の同期に失敗した: HTTP ${res.status}`)
			onError?.({ code: 'push.sync_http_error', status: res.status })
			return false
		}
		return true
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err)
		onLog(`購読情報の同期に失敗した: ${message}`)
		onError?.({ code: 'push.sync_network_error', detail: message })
		return false
	}
}

export const SW_READY_TIMEOUT_MS = 1500

export async function getServiceWorkerRegistration(
	timeoutMs: number = SW_READY_TIMEOUT_MS
): Promise<ServiceWorkerRegistration | null> {
	const existing = await navigator.serviceWorker.getRegistration()
	if (existing) return existing
	// SW ブロック環境等で register が動かない場合、ready は永遠に解決しないため上限を設ける
	let timer: number | undefined
	try {
		return await Promise.race([
			navigator.serviceWorker.ready,
			new Promise<null>((resolve) => {
				timer = window.setTimeout(() => resolve(null), timeoutMs)
			})
		])
	} finally {
		if (timer !== undefined) window.clearTimeout(timer)
	}
}

// getCurrentSubscription は今の Push 購読のみを返す (バックエンド同期は別途バックグラウンドで行う)。
export async function getCurrentSubscription(timeoutMs: number = SW_READY_TIMEOUT_MS): Promise<PushSubscription | null> {
	if (!isPushSupported()) return null
	const reg = await getServiceWorkerRegistration(timeoutMs)
	if (!reg) return null
	return reg.pushManager.getSubscription()
}

// subscribePush は通知の許可を求め、購読してサーバーへ登録する。
export async function subscribePush(apiBase: string = API_BASE): Promise<void> {
	if (!isPushSupported()) {
		throw new PushError(
			{ code: 'push.unsupported' },
			'このブラウザは Web Push に対応していない (iOS はホーム画面に追加して開く必要がある)。'
		)
	}
	const permission = await Notification.requestPermission()
	if (permission !== 'granted') {
		throw new PushError(
			{ code: 'push.permission_denied', detail: permission },
			`通知が許可されなかった: ${permission}`
		)
	}
	const reg = await navigator.serviceWorker.ready
	const vapidRes = await fetch(`${apiBase}/api/vapid-public-key`, { credentials: 'include' })
	if (!vapidRes.ok) {
		throw new PushError(
			{ code: 'push.vapid_failed', status: vapidRes.status },
			'VAPID 公開鍵の取得に失敗した。'
		)
	}
	const { publicKey } = (await vapidRes.json()) as { publicKey: string }
	const sub = await reg.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: urlBase64ToUint8Array(publicKey)
	})
	const saveRes = await fetch(`${apiBase}/api/subscribe`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(sub)
	})
	if (!saveRes.ok) {
		throw new PushError(
			{ code: 'push.subscribe_failed', status: saveRes.status },
			'サーバーへの購読登録に失敗した。'
		)
	}
}

// unsubscribePush は購読を解除し、サーバーからも消す。
export async function unsubscribePush(apiBase: string = API_BASE): Promise<void> {
	const reg = await navigator.serviceWorker.ready
	const sub = await reg.pushManager.getSubscription()
	if (!sub) return
	await sub.unsubscribe()
	await fetch(`${apiBase}/api/unsubscribe`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ endpoint: sub.endpoint })
	})
}

// sendTestNotify はテスト通知の送信をサーバーへ頼む。
export async function sendTestNotify(
	apiBase: string = API_BASE,
	payload: { title?: string; body?: string } = {}
): Promise<void> {
	const res = await fetch(`${apiBase}/api/test-notify`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			title: payload.title || 'テスト通知',
			body: payload.body || 'これは Nuage Notify からのテスト通知である。',
			level: 'success'
		})
	})
	if (!res.ok) {
		throw new PushError(
			{ code: 'push.test_failed', status: res.status },
			`送信要求に失敗した: HTTP ${res.status}`
		)
	}
}
