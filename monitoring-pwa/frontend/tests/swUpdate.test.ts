import { describe, expect, test } from 'bun:test'
import { hasDraft, setupSwUpdate, type SwUpdateEnv } from '../src/utils/swUpdate'

function makeEnv(opts: { controller: boolean; draft?: string; updateFails?: boolean }) {
	const containerHandlers: Record<string, () => void> = {}
	const docHandlers: Record<string, (() => void)[]> = {}
	const intervals: (() => void)[] = []
	const warnings: string[] = []
	let reloads = 0
	let updates = 0
	let visible = true
	const doc = {
		draft: opts.draft ?? '',
		addEventListener: (t: string, h: () => void) => {
			;(docHandlers[t] ||= []).push(h)
		},
		querySelectorAll: () => [{ value: doc.draft }]
	}
	const env: SwUpdateEnv = {
		container: {
			controller: opts.controller ? ({} as ServiceWorker) : null,
			addEventListener: ((t: string, h: () => void) => {
				containerHandlers[t] = h
			}) as unknown as ServiceWorkerContainer['addEventListener'],
			register: () =>
				Promise.resolve({
					update: () => {
						updates++
						return opts.updateFails ? Promise.reject(new Error('offline')) : Promise.resolve()
					}
				} as unknown as ServiceWorkerRegistration)
		},
		doc,
		reload: () => {
			reloads++
		},
		setInterval: (h) => {
			intervals.push(h)
			return 0
		},
		whenLoaded: (cb) => cb(),
		visible: () => visible,
		warn: (m) => {
			warnings.push(m)
		}
	}
	setupSwUpdate(env)
	const flush = () => new Promise((r) => setTimeout(r, 0))
	return {
		doc,
		fire: () => containerHandlers['controllerchange'](),
		setVisible: (v: boolean) => {
			visible = v
			docHandlers['visibilitychange'].forEach((h) => h())
		},
		reloads: () => reloads,
		updates: () => updates,
		warnings: () => warnings,
		intervals,
		flush
	}
}

describe('swUpdate', () => {
	test('新しい版に切り替わったら読み直す', () => {
		const e = makeEnv({ controller: true })
		e.fire()
		expect(e.reloads()).toBe(1)
	})
	test('初回インストールの制御取得では読み直さず、その後の切り替えでは読み直す', () => {
		const e = makeEnv({ controller: false })
		e.fire()
		expect(e.reloads()).toBe(0)
		e.fire()
		expect(e.reloads()).toBe(1)
	})
	test('下書きがある間は、見えていても隠れていても読み直さない', () => {
		const e = makeEnv({ controller: true, draft: '書きかけ' })
		e.fire()
		e.setVisible(false)
		e.setVisible(true)
		expect(e.reloads()).toBe(0)
	})
	test('下書きが空になったら、待っていた読み直しを行う', () => {
		const e = makeEnv({ controller: true, draft: '書きかけ' })
		e.fire()
		e.doc.draft = ''
		e.intervals[e.intervals.length - 1]()
		expect(e.reloads()).toBe(1)
	})
	test('読み直しは 1 回までである', () => {
		const e = makeEnv({ controller: true })
		e.fire()
		e.fire()
		e.setVisible(false)
		expect(e.reloads()).toBe(1)
	})
	test('画面に戻ったとき更新を確かめ、失敗は警告に出す', async () => {
		const e = makeEnv({ controller: true, updateFails: true })
		e.setVisible(true)
		await e.flush()
		expect(e.updates()).toBe(1)
		expect(e.warnings().length).toBe(1)
	})
	test('空白だけの欄は下書きとみなさず、入力があれば下書きとみなす', () => {
		expect(hasDraft({ addEventListener() {}, querySelectorAll: () => [{ value: '  ' }] })).toBe(false)
		expect(hasDraft({ addEventListener() {}, querySelectorAll: () => [{ value: 'a' }] })).toBe(true)
	})
})
