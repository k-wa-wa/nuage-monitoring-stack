import type { ReactNode } from 'react'
import { useNuageUILabels } from '../shell/labels'

/** 読み込み中の印である。 */
export function Spinner({ size = 20, label }: { size?: number; label?: string }) {
	const labels = useNuageUILabels()
	return <span className="nui-spinner" role="status" aria-label={label ?? labels.loading} style={{ width: size, height: size }} />
}

interface LoadingStateProps {
	size?: number
	label?: string
	message?: ReactNode
	/** 親の残り領域を埋めて上下左右の中央に置く */
	fill?: boolean
	className?: string
}

/** 領域の中央に読み込み中のスピナーと任意の案内を出す。 */
export function LoadingState({ size = 24, label, message, fill = false, className }: LoadingStateProps) {
	const labels = useNuageUILabels()
	const resolvedLabel = label ?? labels.loading
	return (
		<div
			className={`nui-loading-state ${className ?? ''}`.trim()}
			data-fill={fill ? 'true' : 'false'}
			role="status"
			aria-label={typeof message === 'string' ? message : resolvedLabel}
		>
			<Spinner size={size} label={resolvedLabel} />
			{message ? <p className="nui-loading-message">{message}</p> : null}
		</div>
	)
}

/** 中身が無い時の案内である。 */
export function EmptyState({ children }: { children: ReactNode }) {
	return <div className="nui-empty">{children}</div>
}
