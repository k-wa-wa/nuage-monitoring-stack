// Service Worker の登録と、新しい版への切り替え（読み直し）を扱う。
// 新しい SW は sw.ts の skipWaiting / clientsClaim で即座に有効になる。
// 開いている画面は古い JS のままなので、制御が移ったことを検知して読み直す。

// 長く開きっぱなしの PWA でも新しい版に気づけるよう、SW の更新確認を行う間隔 (ms) である。
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
// 下書きがあって読み直しを待っている間、下書きが空になったかを確かめる間隔 (ms) である。
export const DRAFT_RECHECK_INTERVAL_MS = 5 * 1000

export interface SwUpdateEnv {
	container: Pick<ServiceWorkerContainer, 'addEventListener' | 'register'> & {
		controller: ServiceWorkerContainer['controller']
	}
	doc: Pick<Document, 'addEventListener'> & {
		querySelectorAll: (selector: string) => ArrayLike<{ value: string }>
	}
	reload: () => void
	setInterval: (handler: () => void, ms: number) => unknown
	// 文書の読み込み完了後に呼ぶ（SW の precache を初回描画と競合させない）
	whenLoaded: (callback: () => void) => void
	visible: () => boolean
	warn: (message: string, error: unknown) => void
}

// 文字を打ち込む欄（読み直すと失われる）を明示して数える。
const DRAFT_SELECTOR = 'textarea, input[type=text], input[type=search], input[type=password], input[type=email], input[type=url]'

// 入力欄に未送信の文字があるか。
export function hasDraft(doc: SwUpdateEnv['doc']): boolean {
	return Array.from(doc.querySelectorAll(DRAFT_SELECTOR)).some((el) => el.value.trim() !== '')
}

// 新しい版に切り替わったとき、下書きが無ければ読み直す。下書きがある間は、画面が隠れていても読み直さない。
// 読み直しは 1 つの文書につき 1 回までで、繰り返しにはならない。
export function setupSwUpdate(env: SwUpdateEnv): void {
	// 初めて開いた文書は、初回インストールの clientsClaim で制御が付く。その 1 回目は読み直さず、2 回目から読み直す
	let controlled = env.container.controller !== null
	let pending = false
	let reloaded = false
	let recheckStarted = false

	const tryReload = () => {
		if (!pending || reloaded) return
		if (hasDraft(env.doc)) return
		reloaded = true
		env.reload()
	}

	env.container.addEventListener('controllerchange', () => {
		if (!controlled) {
			controlled = true
			return
		}
		pending = true
		tryReload()
		// 下書きが送信などで空になるのを待つ
		if (!reloaded && !recheckStarted) {
			recheckStarted = true
			env.setInterval(tryReload, DRAFT_RECHECK_INTERVAL_MS)
		}
	})
	env.doc.addEventListener('visibilitychange', tryReload)

	env.whenLoaded(() => {
		const registration = env.container.register('/sw.js', { scope: '/' })
		registration.catch((err) => env.warn('Service Worker の登録に失敗した', err))
		const check = () => {
			registration
				.then((reg) => reg.update())
				.catch((err) => env.warn('Service Worker の更新確認に失敗した', err))
		}
		// 画面に戻ってきたとき、および一定間隔で更新を確かめる
		env.doc.addEventListener('visibilitychange', () => {
			if (env.visible()) check()
		})
		env.setInterval(check, UPDATE_CHECK_INTERVAL_MS)
	})
}

export function registerServiceWorker(): void {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
	setupSwUpdate({
		container: navigator.serviceWorker,
		doc: document,
		reload: () => window.location.reload(),
		setInterval: (handler, ms) => window.setInterval(handler, ms),
		whenLoaded: (callback) => {
			if (document.readyState === 'complete') callback()
			else window.addEventListener('load', callback, { once: true })
		},
		visible: () => document.visibilityState === 'visible',
		warn: (message, error) => console.warn(message, error)
	})
}
