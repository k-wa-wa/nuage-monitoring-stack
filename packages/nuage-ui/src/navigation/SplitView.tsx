import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

export const DEFAULT_ASIDE_WIDTH = 420
export const MIN_ASIDE_WIDTH = 320
export const MAX_ASIDE_WIDTH = 720
const KEYBOARD_STEP = 16
const KEYBOARD_STEP_LARGE = 48
const SIDEBAR_AND_MIN_MAIN_WIDTH = 560

export interface SplitViewProps {
	/** 左の列 (一覧・ナビゲーション) */
	sidebar: ReactNode
	/** 真ん中 (今開いている画面) */
	main: ReactNode
	/** 右の列 (スレッドや詳細)。無ければ出さない */
	aside?: ReactNode
	/** 右の列の幅 (px)。未指定時はコンポーネント内の状態で管理する */
	asideWidth?: number
	/** 右の列の幅が操作で変わった時に呼ばれる */
	onAsideWidthChange?: (width: number) => void
	/** 右の列の最小幅 (px)。既定 320 */
	minAsideWidth?: number
	/** 右の列の最大幅 (px)。既定 720 */
	maxAsideWidth?: number
	/** ダブルクリック時の初期幅 (px)。既定 420 */
	defaultAsideWidth?: number
}

function clampWidth(value: number, min: number, max: number): number {
	const safeMax = Math.max(min, max)
	return Math.round(Math.min(safeMax, Math.max(min, value)))
}

/** PC・タブレットで、一覧と中身 (と詳細) を左右に並べる。右ペイン境界はドラッグ・キーボード操作で幅調整できる。 */
export function SplitView({
	sidebar,
	main,
	aside,
	asideWidth,
	onAsideWidthChange,
	minAsideWidth = MIN_ASIDE_WIDTH,
	maxAsideWidth = MAX_ASIDE_WIDTH,
	defaultAsideWidth = DEFAULT_ASIDE_WIDTH
}: SplitViewProps) {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const [internalWidth, setInternalWidth] = useState(() => clampWidth(defaultAsideWidth, minAsideWidth, maxAsideWidth))
	const [resizing, setResizing] = useState(false)

	const isControlled = asideWidth !== undefined
	const currentWidth = clampWidth(isControlled ? asideWidth : internalWidth, minAsideWidth, maxAsideWidth)

	const getEffectiveMax = useCallback(() => {
		const containerWidth = containerRef.current?.clientWidth ?? 0
		if (containerWidth <= 0) return maxAsideWidth
		return Math.min(maxAsideWidth, Math.max(minAsideWidth, containerWidth - SIDEBAR_AND_MIN_MAIN_WIDTH))
	}, [maxAsideWidth, minAsideWidth])

	const commitWidth = useCallback(
		(next: number) => {
			const clamped = clampWidth(next, minAsideWidth, getEffectiveMax())
			if (!isControlled) setInternalWidth(clamped)
			onAsideWidthChange?.(clamped)
		},
		[getEffectiveMax, isControlled, minAsideWidth, onAsideWidthChange]
	)

	const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)

	useEffect(() => {
		if (!resizing) return

		const handleMove = (e: globalThis.PointerEvent) => {
			const drag = dragRef.current
			if (!drag) return
			commitWidth(drag.startWidth + (drag.startX - e.clientX))
		}
		const handleEnd = () => {
			dragRef.current = null
			setResizing(false)
		}

		window.addEventListener('pointermove', handleMove)
		window.addEventListener('pointerup', handleEnd)
		window.addEventListener('pointercancel', handleEnd)
		return () => {
			window.removeEventListener('pointermove', handleMove)
			window.removeEventListener('pointerup', handleEnd)
			window.removeEventListener('pointercancel', handleEnd)
		}
	}, [resizing, commitWidth])

	const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return
		e.preventDefault()
		dragRef.current = { startX: e.clientX, startWidth: currentWidth }
		setResizing(true)
	}

	const handleDoubleClick = () => {
		commitWidth(defaultAsideWidth)
	}

	const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? KEYBOARD_STEP_LARGE : KEYBOARD_STEP
		switch (e.key) {
			case 'ArrowLeft':
				e.preventDefault()
				commitWidth(currentWidth + step)
				break
			case 'ArrowRight':
				e.preventDefault()
				commitWidth(currentWidth - step)
				break
			case 'Home':
				e.preventDefault()
				commitWidth(minAsideWidth)
				break
			case 'End':
				e.preventDefault()
				commitWidth(getEffectiveMax())
				break
		}
	}

	const style = {
		'--nui-aside-width': `${currentWidth}px`,
		'--nui-aside-min': `${minAsideWidth}px`,
		'--nui-aside-max': `${maxAsideWidth}px`
	} as CSSProperties

	return (
		<div
			ref={containerRef}
			className="nui-split"
			style={style}
			data-has-aside={aside ? 'true' : 'false'}
			data-resizing={resizing ? 'true' : 'false'}
		>
			<aside className="nui-split-sidebar">{sidebar}</aside>
			<main className="nui-split-main">{main}</main>
			{aside ? (
				<section className="nui-split-aside">
					<div
						className="nui-split-resizer"
						role="separator"
						tabIndex={0}
						aria-orientation="vertical"
						aria-label="スレッドペインの幅を調整"
						aria-valuemin={minAsideWidth}
						aria-valuemax={maxAsideWidth}
						aria-valuenow={currentWidth}
						data-dragging={resizing ? 'true' : 'false'}
						onPointerDown={handlePointerDown}
						onDoubleClick={handleDoubleClick}
						onKeyDown={handleKeyDown}
					/>
					{aside}
				</section>
			) : null}
		</div>
	)
}
