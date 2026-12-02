import { useSyncExternalStore } from 'react'
import { DEFAULT_ASIDE_WIDTH, MAX_ASIDE_WIDTH, MIN_ASIDE_WIDTH } from '@nuage/ui'
import type { Locale } from '../types/i18n'
import { isSupportedLocale } from '../utils/locale'

export const PREFERENCES_VERSION = 1
export const PREFERENCES_STORAGE_KEY = 'nuage-notify:preferences'

export interface Preferences {
	/** PC 表示時のスレッドペイン幅 (px) */
	threadPaneWidth: number
	/** 表示言語の明示選択。未設定時は null（ブラウザー言語または日本語へフォールバック） */
	locale: Locale | null
}

export const DEFAULT_PREFERENCES: Preferences = {
	threadPaneWidth: DEFAULT_ASIDE_WIDTH,
	locale: null
}

interface StoredPreferencesEnvelope {
	version: number
	data: Partial<Preferences>
}

export interface StorageLike {
	getItem: (key: string) => string | null
	setItem: (key: string, value: string) => void
	removeItem?: (key: string) => void
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
	return Math.round(Math.min(max, Math.max(min, value)))
}

const VALIDATORS: { [K in keyof Preferences]: (value: unknown) => Preferences[K] } = {
	threadPaneWidth: (v) => clampInt(v, MIN_ASIDE_WIDTH, MAX_ASIDE_WIDTH, DEFAULT_PREFERENCES.threadPaneWidth),
	locale: (v) => (isSupportedLocale(v) ? v : DEFAULT_PREFERENCES.locale)
}

function normalizePreferences(raw: unknown): Preferences {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { ...DEFAULT_PREFERENCES }
	}
	const record = raw as Record<string, unknown>
	return {
		threadPaneWidth: VALIDATORS.threadPaneWidth(record.threadPaneWidth),
		locale: VALIDATORS.locale(record.locale)
	}
}

function migratePreferences(version: number, data: unknown): Preferences {
	// 将来スキーマ版が上がったときはここで段階移行する
	if (version > PREFERENCES_VERSION) {
		return normalizePreferences(data)
	}
	return normalizePreferences(data)
}

function parseStoredPreferences(rawText: string | null): Preferences {
	if (!rawText) return { ...DEFAULT_PREFERENCES }
	try {
		const parsed: unknown = JSON.parse(rawText)
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { ...DEFAULT_PREFERENCES }
		}
		const obj = parsed as Record<string, unknown>
		if (typeof obj.version === 'number' && 'data' in obj) {
			return migratePreferences(obj.version, obj.data)
		}
		return normalizePreferences(obj)
	} catch {
		return { ...DEFAULT_PREFERENCES }
	}
}

function safeDefaultStorage(): StorageLike | undefined {
	if (typeof window === 'undefined') return undefined
	try {
		return window.localStorage
	} catch {
		return undefined
	}
}

function shallowEqualPreferences(a: Preferences, b: Preferences): boolean {
	return a.threadPaneWidth === b.threadPaneWidth && a.locale === b.locale
}

/**
 * UI・動作設定を管理する拡張可能なストア。
 * スキーマ版管理・クランプ/バリデーション・localStorage 永続化・React 購読を一括で担う。
 */
export class PreferencesStore {
	private state: Preferences
	private listeners = new Set<() => void>()
	private storage: StorageLike | undefined
	private storageKey: string

	constructor(storage: StorageLike | undefined = safeDefaultStorage(), storageKey = PREFERENCES_STORAGE_KEY) {
		this.storage = storage
		this.storageKey = storageKey
		this.state = this.load()
	}

	private load(): Preferences {
		if (!this.storage) return { ...DEFAULT_PREFERENCES }
		try {
			return parseStoredPreferences(this.storage.getItem(this.storageKey))
		} catch {
			return { ...DEFAULT_PREFERENCES }
		}
	}

	private save(next: Preferences): void {
		if (!this.storage) return
		try {
			const envelope: StoredPreferencesEnvelope = {
				version: PREFERENCES_VERSION,
				data: next
			}
			this.storage.setItem(this.storageKey, JSON.stringify(envelope))
		} catch {
			// localStorage が無効・容量超過のときも画面操作は継続する
		}
	}

	get = (): Preferences => this.state

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	private commit(next: Preferences): void {
		if (shallowEqualPreferences(this.state, next)) return
		this.state = next
		this.save(next)
		this.listeners.forEach((l) => l())
	}

	set<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
		const validated = VALIDATORS[key](value)
		if (Object.is(this.state[key], validated)) return
		this.commit({ ...this.state, [key]: validated })
	}

	update(patch: Partial<Preferences>): void {
		const next = normalizePreferences({ ...this.state, ...patch })
		this.commit(next)
	}

	reset(): void {
		this.commit({ ...DEFAULT_PREFERENCES })
	}

	syncFromStorage(): void {
		const next = this.load()
		if (shallowEqualPreferences(this.state, next)) return
		this.state = next
		this.listeners.forEach((l) => l())
	}
}

export const preferencesStore = new PreferencesStore()

if (typeof window !== 'undefined') {
	window.addEventListener('storage', (event) => {
		if (event.key === PREFERENCES_STORAGE_KEY) {
			preferencesStore.syncFromStorage()
		}
	})
}

export function usePreference<K extends keyof Preferences>(key: K): Preferences[K] {
	return useSyncExternalStore(preferencesStore.subscribe, () => preferencesStore.get()[key])
}

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
	preferencesStore.set(key, value)
}

export function resetPreferences(): void {
	preferencesStore.reset()
}
