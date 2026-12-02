import { describe, expect, test } from 'bun:test'
import { setupSwUpdate, type SwUpdateEnv } from '../src/utils/swUpdate'

function makeEnv(opts: { controller: boolean; draft?: string; visibility?: 'visible' | 'hidden' }) {
	const containerHandlers: Record<string, () => void> = {}
	const docHandlers: Record<string, (() => void)[]> = {}
	let reloads = 0
	let updates = 0
	let interval: (() => void) | null = null
	const doc = {
		visibilityState: (opts.visibility ?? 'visible') as DocumentVisibilityState,
		draft: opts.draft ?? '',
		addEventListener: (t: string, h: () => void) => {
			;(docHandlers[t] ||= []).push(h)
		},
		querySelectorAll: () => [{ value: doc.draft }]
	}
	const env = {
		container: {
			controller: opts.controller ? ({} as ServiceWorker) : null,
			addEventListener: (t: string, h: () => void) => {
				containerHandlers[t] = h
			},
			register: () => Promise.resolve({ update: () => { updates++; return Promise.resolve() } } as unknown as ServiceWorkerRegistration)
		},
		doc,
		reload: () => { reloads++ },
		setInterval: (h: () => void) => { interval = h; return 0 }
	} as unknown as SwUpdateEnv
	setupSwUpdate(env)
	return {
		doc,
		fire: () => containerHandlers['controllerchange'](),
		visibility: (v: 'visible' | 'hidden') => { doc.visibilityState = v; docHandlers['visibilitychange'].forEach((h) => h()) },
		reloads: () => reloads,
		updates: () => updates,
		tick: () => interval!()
	}
}

describe('swUpdate', () => {
	test('新しい版に切り替わったら読み直す', () => {
		const e = makeEnv({ controller: true })
		e.fire()
		expect(e.reloads()).toBe(1)
	})
	test('初回インストール (制御なしから) では読み直さない', () => {
		const e = makeEnv({ controller: false })
		e.fire()
		expect(e.reloads()).toBe(0)
	})
	test('下書きがあって画面が見えている間は待ち、隠れたら読み直す', () => {
		const e = makeEnv({ controller: true, draft: '書きかけ' })
		e.fire()
		expect(e.reloads()).toBe(0)
		e.visibility('hidden')
		expect(e.reloads()).toBe(1)
	})
	test('画面が隠れているときは下書きがあっても読み直す', () => {
		const e = makeEnv({ controller: true, draft: 'x', visibility: 'hidden' })
		e.fire()
		expect(e.reloads()).toBe(1)
	})
	test('読み直しは 1 回までである', () => {
		const e = makeEnv({ controller: true })
		e.fire()
		e.fire()
		e.visibility('hidden')
		expect(e.reloads()).toBe(1)
	})
	test('画面に戻ったときと定期的に更新を確かめる', async () => {
		const e = makeEnv({ controller: true })
		e.visibility('visible')
		e.tick()
		await Promise.resolve()
		await Promise.resolve()
		await new Promise((r) => setTimeout(r, 0))
		expect(e.updates()).toBe(2)
	})
})
