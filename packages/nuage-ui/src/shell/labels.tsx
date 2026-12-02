import { createContext, useContext, useMemo, type ReactNode } from 'react'

export interface NuageUILabels {
	/** 戻るボタンの読み上げラベル */
	back: string
	/** モーダルを閉じるボタンの読み上げラベル */
	close: string
	/** スピナー・読み込み表示の既定の読み上げラベル */
	loading: string
	/** 検索欄の既定プレースホルダー・読み上げラベル */
	search: string
	/** 検索欄のクリアボタンの読み上げラベル */
	clear: string
	/** タブバーのナビゲーションラベル */
	tabs: string
	/** SplitView の右ペイン幅調整セパレーターの読み上げラベル */
	resizeAside: string
	/** 件数バッジの読み上げラベル生成関数 */
	badgeCount: (count: number) => string
}

export const DEFAULT_NUAGE_UI_LABELS: NuageUILabels = {
	back: '戻る',
	close: '閉じる',
	loading: '読み込み中',
	search: '検索',
	clear: '消す',
	tabs: 'タブ',
	resizeAside: 'スレッドペインの幅を調整',
	badgeCount: (count) => `${count} 件`
}

const NuageUILabelsContext = createContext<NuageUILabels>(DEFAULT_NUAGE_UI_LABELS)

/** 共通 UI の既定ラベルを上書きして子孫に提供する。未指定の項目は日本語の既定値を使う。 */
export function NuageUIProvider({
	labels,
	children
}: {
	labels?: Partial<NuageUILabels>
	children: ReactNode
}) {
	const parent = useContext(NuageUILabelsContext)
	const value = useMemo<NuageUILabels>(
		() => (labels ? { ...parent, ...labels } : parent),
		[parent, labels]
	)
	return <NuageUILabelsContext.Provider value={value}>{children}</NuageUILabelsContext.Provider>
}

export function useNuageUILabels(): NuageUILabels {
	return useContext(NuageUILabelsContext)
}
