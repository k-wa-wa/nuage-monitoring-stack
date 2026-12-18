import { useLayoutEffect, useRef, type ReactNode, type UIEvent } from 'react'
import {
	evaluateAutoHideScroll,
	INITIAL_AUTO_HIDE_SCROLL_STATE,
	LoadingState,
	Toolbar,
	useNuage,
	useScrollChrome
} from '@nuage/ui'
import { useIsTopPage, usePageLocation } from '@nuage/ui/router'

interface ListPageProps {
	title: ReactNode
	headerExtra?: ReactNode
	loading?: boolean
	loadingMessage?: string
	items: readonly unknown[] | null
	children: ReactNode
}

/** 一覧の更新による位置補正を、読み進めるスクロールから除外する。 */
export default function ListPage({ title, headerExtra, loading, loadingMessage, items, children }: ListPageProps) {
	const { barsHidden, setBarsHidden, resetBars } = useScrollChrome()
	const { pathname } = useNuage()
	const location = usePageLocation()
	// 非表示のタブにもスタックの先頭があるため、実際に開いているパスとも照合する。
	const active = useIsTopPage() && location.pathname === pathname
	const toolbar = useRef<HTMLElement>(null)
	const body = useRef<HTMLDivElement>(null)
	const scroll = useRef(INITIAL_AUTO_HIDE_SCROLL_STATE)

	useLayoutEffect(() => {
		const header = toolbar.current!
		const scroller = body.current!
		const measure = () => scroller.style.setProperty('--nui-toolbar-height', `${header.offsetHeight}px`)
		measure()
		const observer = new ResizeObserver(measure)
		observer.observe(header)
		return () => observer.disconnect()
	}, [])

	// 先頭への追加でブラウザーが閲覧位置を保ったとき、scroll イベントより先に判定の基準を合わせる。
	useLayoutEffect(() => {
		if (!active) return
		const top = body.current!.scrollTop
		scroll.current = { lastScrollTop: top, anchorTop: top, direction: null, hidden: barsHidden }
		if (top <= 0 && barsHidden) resetBars()
	}, [active, items, barsHidden, resetBars])

	function handleScroll({ currentTarget }: UIEvent<HTMLDivElement>) {
		if (!active) return
		const { scrollTop, scrollHeight, clientHeight } = currentTarget
		const next = evaluateAutoHideScroll(scroll.current, {
			scrollTop,
			scrollHeight,
			clientHeight,
			minHideScrollTop: toolbar.current!.offsetHeight
		})
		scroll.current = next
		if (next.hidden !== barsHidden) setBarsHidden(next.hidden)
	}

	return (
		<div className="nui-page">
			<Toolbar
				toolbarRef={toolbar}
				title={title}
				extra={headerExtra}
				autoHide
				hidden={active && barsHidden}
				onFocus={resetBars}
			/>
			<div ref={body} className="nui-page-body nui-scroll" onScroll={handleScroll}>
				<div className="nui-page-content">
					{loading ? <LoadingState message={loadingMessage} fill /> : children}
				</div>
			</div>
		</div>
	)
}
