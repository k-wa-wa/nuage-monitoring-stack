import { describe, expect, test } from 'bun:test'
import { DEFAULT_ASIDE_WIDTH, MAX_ASIDE_WIDTH, MIN_ASIDE_WIDTH } from '@nuage/ui'
import {
	DEFAULT_PREFERENCES,
	PREFERENCES_STORAGE_KEY,
	PREFERENCES_VERSION,
	PreferencesStore,
	type StorageLike
} from '../src/state/preferences'

function createMemoryStorage(initial?: Record<string, string>): StorageLike & { data: Record<string, string> } {
	const data: Record<string, string> = { ...initial }
	return {
		data,
		getItem: (k) => (k in data ? data[k] : null),
		setItem: (k, v) => {
			data[k] = v
		},
		removeItem: (k) => {
			delete data[k]
		}
	}
}

describe('PreferencesStore', () => {
	test('初期状態は既定値を使い、値をクランプして永続化する', () => {
		const storage = createMemoryStorage()
		const store = new PreferencesStore(storage)
		expect(store.get()).toEqual(DEFAULT_PREFERENCES)
		expect(store.get().threadPaneWidth).toBe(DEFAULT_ASIDE_WIDTH)

		let notifications = 0
		const unsub = store.subscribe(() => {
			notifications += 1
		})

		store.set('threadPaneWidth', 512.4)
		expect(store.get().threadPaneWidth).toBe(512)
		expect(notifications).toBe(1)

		// 同じ値では通知されない
		store.set('threadPaneWidth', 512)
		expect(notifications).toBe(1)

		// 範囲外の値は最小・最大幅にクランプされる
		store.set('threadPaneWidth', 50)
		expect(store.get().threadPaneWidth).toBe(MIN_ASIDE_WIDTH)
		store.set('threadPaneWidth', 5000)
		expect(store.get().threadPaneWidth).toBe(MAX_ASIDE_WIDTH)

		// 再生成しても保存された値が復元される
		const reloaded = new PreferencesStore(storage)
		expect(reloaded.get().threadPaneWidth).toBe(MAX_ASIDE_WIDTH)
		const rawEnvelope = JSON.parse(storage.data[PREFERENCES_STORAGE_KEY]) as { version: number }
		expect(rawEnvelope.version).toBe(PREFERENCES_VERSION)

		store.reset()
		expect(store.get()).toEqual(DEFAULT_PREFERENCES)
		unsub()
	})

	test('破損した JSON や不正な型の値は安全に既定値へフォールバックする', () => {
		const broken = createMemoryStorage({ [PREFERENCES_STORAGE_KEY]: '{invalid-json' })
		expect(new PreferencesStore(broken).get()).toEqual(DEFAULT_PREFERENCES)

		const invalidValue = createMemoryStorage({
			[PREFERENCES_STORAGE_KEY]: JSON.stringify({
				version: 1,
				data: { threadPaneWidth: 'not-a-number' }
			})
		})
		expect(new PreferencesStore(invalidValue).get()).toEqual(DEFAULT_PREFERENCES)

		const clampedOnLoad = createMemoryStorage({
			[PREFERENCES_STORAGE_KEY]: JSON.stringify({
				version: 1,
				data: { threadPaneWidth: 9999 }
			})
		})
		expect(new PreferencesStore(clampedOnLoad).get().threadPaneWidth).toBe(MAX_ASIDE_WIDTH)
	})

	test('storage が例外を投げてもクラッシュしない', () => {
		const failingStorage: StorageLike = {
			getItem: () => {
				throw new Error('denied')
			},
			setItem: () => {
				throw new Error('quota')
			}
		}
		const store = new PreferencesStore(failingStorage)
		expect(store.get()).toEqual(DEFAULT_PREFERENCES)
		store.set('threadPaneWidth', 480)
		expect(store.get().threadPaneWidth).toBe(480)
	})

	test('locale を保存・復元でき、threadPaneWidth の設定と互いに干渉しない', () => {
		const legacyStorage = createMemoryStorage({
			[PREFERENCES_STORAGE_KEY]: JSON.stringify({
				version: 1,
				data: { threadPaneWidth: 500 }
			})
		})
		const store = new PreferencesStore(legacyStorage)
		expect(store.get()).toEqual({ threadPaneWidth: 500, locale: null })

		store.set('locale', 'en')
		expect(store.get()).toEqual({ threadPaneWidth: 500, locale: 'en' })

		store.set('threadPaneWidth', 560)
		expect(store.get()).toEqual({ threadPaneWidth: 560, locale: 'en' })

		const reloaded = new PreferencesStore(legacyStorage)
		expect(reloaded.get()).toEqual({ threadPaneWidth: 560, locale: 'en' })

		const invalidLocaleStorage = createMemoryStorage({
			[PREFERENCES_STORAGE_KEY]: JSON.stringify({
				version: 1,
				data: { threadPaneWidth: 460, locale: 'fr' }
			})
		})
		expect(new PreferencesStore(invalidLocaleStorage).get()).toEqual({
			threadPaneWidth: 460,
			locale: null
		})
	})
})
