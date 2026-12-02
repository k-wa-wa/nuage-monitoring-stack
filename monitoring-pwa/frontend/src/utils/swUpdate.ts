// Service Worker の登録と、新しい版への切り替え（読み直し）を扱う。
// 新しい SW は sw.ts の skipWaiting / clientsClaim で即座に有効になる。
// 開いている画面は古い JS のままなので、制御が移ったことを検知して読み直す。

// 長く開きっぱなしの PWA でも新しい版に気づけるよう、SW の更新確認を行う間隔 (ms) である。
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

export interface SwUpdateEnv {
	container: Pick<ServiceWorkerContainer, 'addEventListener' | 'register'> & {
		controller: ServiceWorkerContainer['controller']
	}
	doc: Pick<Document, 'addEventListener' | 'visibilityState'> & {
		querySelectorAll: (selector: string) => ArrayLike<{ value: string }>
	}
	reload: () => void
	setInterval: (handler: () => void, ms: number) => unknown
}

// 入力欄に未送信の文字があるか。あれば読み直しで失われるので、読み直しを待つ。
export function hasDraft(doc: SwUpdateEnv['doc']): boolean {
	return Array.from(doc.querySelectorAll('textarea, input:not([type=checkbox]):not([type=radio])')).some(
		(el) => el.value.trim() !== ''
	)
}

// 新しい版に切り替わったとき、安全なら読み直す。画面が見えていない、または下書きが空のときだけ読み直す。
// 読み直しは 1 つの文書につき 1 回までで、繰り返しにはならない。
export function setupSwUpdate(env: SwUpdateEnv): { registration: Promise<ServiceWorkerRegistration> } {
	// 初回インストール時の clientsClaim でも controllerchange は起きるので、読み直さない
	const hadController = env.container.controller !== null
	let pending = false
	let reloaded = false

	const tryReload = () => {
		if (!pending || reloaded) return
		if (env.doc.visibilityState === 'visible' && hasDraft(env.doc)) return
		reloaded = true
		env.reload()
	}

	env.container.addEventListener('controllerchange', () => {
		if (!hadController) return
		pending = true
		tryReload()
	})
	// 画面が隠れたら、待っていた読み直しを行う
	env.doc.addEventListener('visibilitychange', () => {
		if (env.doc.visibilityState === 'hidden') tryReload()
	})

	const registration = env.container.register('/sw.js', { scope: '/' })
	const check = () => {
		registration.then((reg) => reg.update()).catch(() => {})
	}
	// 画面に戻ってきたとき、および一定間隔で更新を確かめる
	env.doc.addEventListener('visibilitychange', () => {
		if (env.doc.visibilityState === 'visible') check()
	})
	env.setInterval(check, UPDATE_CHECK_INTERVAL_MS)
	return { registration }
}

export function registerServiceWorker(): void {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
	setupSwUpdate({
		container: navigator.serviceWorker,
		doc: document,
		reload: () => window.location.reload(),
		setInterval: (handler, ms) => window.setInterval(handler, ms)
	})
}
