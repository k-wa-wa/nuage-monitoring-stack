import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_ASIDE_WIDTH, MAX_ASIDE_WIDTH, MIN_ASIDE_WIDTH, SplitView } from './SplitView'

afterEach(cleanup)

describe('SplitView', () => {
	test('aside があるときのみリサイズハンドルを描画し、初期幅は 420px である', () => {
		const { container, rerender } = render(<SplitView sidebar={<div>S</div>} main={<div>M</div>} />)
		expect(screen.queryByRole('separator')).toBeNull()

		rerender(<SplitView sidebar={<div>S</div>} main={<div>M</div>} aside={<div>A</div>} />)
		const sep = screen.getByRole('separator', { name: 'スレッドペインの幅を調整' })
		expect(sep.getAttribute('aria-valuenow')).toBe(String(DEFAULT_ASIDE_WIDTH))
		expect(sep.getAttribute('aria-valuemin')).toBe(String(MIN_ASIDE_WIDTH))
		expect(sep.getAttribute('aria-valuemax')).toBe(String(MAX_ASIDE_WIDTH))
		expect((container.querySelector('.nui-split') as HTMLElement).style.getPropertyValue('--nui-aside-width')).toBe('420px')
	})

	test('ドラッグ操作でリアルタイムに幅が変わり、最小・最大幅でクランプされる', () => {
		const onChange = vi.fn()
		render(
			<SplitView
				sidebar={<div>S</div>}
				main={<div>M</div>}
				aside={<div>A</div>}
				asideWidth={420}
				onAsideWidthChange={onChange}
			/>
		)
		const sep = screen.getByRole('separator')
		fireEvent.pointerDown(sep, { button: 0, clientX: 800 })
		expect(sep.getAttribute('data-dragging')).toBe('true')

		// 左へ 80px 動かすと幅が 500px になる
		fireEvent.pointerMove(window, { clientX: 720 })
		expect(onChange).toHaveBeenLastCalledWith(500)

		// 極端に左へ動かしても MAX_ASIDE_WIDTH で止まる
		fireEvent.pointerMove(window, { clientX: 100 })
		expect(onChange).toHaveBeenLastCalledWith(MAX_ASIDE_WIDTH)

		// 極端に右へ動かしても MIN_ASIDE_WIDTH で止まる
		fireEvent.pointerMove(window, { clientX: 2000 })
		expect(onChange).toHaveBeenLastCalledWith(MIN_ASIDE_WIDTH)

		fireEvent.pointerUp(window)
		expect(sep.getAttribute('data-dragging')).toBe('false')
	})

	test('ダブルクリックで初期幅にリセットされる', () => {
		const onChange = vi.fn()
		render(
			<SplitView
				sidebar={<div>S</div>}
				main={<div>M</div>}
				aside={<div>A</div>}
				asideWidth={560}
				onAsideWidthChange={onChange}
			/>
		)
		fireEvent.doubleClick(screen.getByRole('separator'))
		expect(onChange).toHaveBeenCalledWith(DEFAULT_ASIDE_WIDTH)
	})

	test('キーボード操作 (ArrowLeft/ArrowRight/Home/End) で幅を調整できる', () => {
		const onChange = vi.fn()
		render(
			<SplitView
				sidebar={<div>S</div>}
				main={<div>M</div>}
				aside={<div>A</div>}
				asideWidth={420}
				onAsideWidthChange={onChange}
			/>
		)
		const sep = screen.getByRole('separator')
		fireEvent.keyDown(sep, { key: 'ArrowLeft' })
		expect(onChange).toHaveBeenLastCalledWith(436)

		fireEvent.keyDown(sep, { key: 'ArrowRight', shiftKey: true })
		expect(onChange).toHaveBeenLastCalledWith(372)

		fireEvent.keyDown(sep, { key: 'Home' })
		expect(onChange).toHaveBeenLastCalledWith(MIN_ASIDE_WIDTH)

		fireEvent.keyDown(sep, { key: 'End' })
		expect(onChange).toHaveBeenLastCalledWith(MAX_ASIDE_WIDTH)
	})
})
