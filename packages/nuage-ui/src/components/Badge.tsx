import type { ReactNode } from 'react'
import { useNuageUILabels } from '../shell/labels'

/** 未読数などの数のバッジである。0 以下なら出さない。99 を超えたら 99+。 */
export function Badge({
	count,
	label,
	displayCount,
	className
}: {
	count: number
	label?: string
	displayCount?: string
	className?: string
}) {
	const labels = useNuageUILabels()
	if (count <= 0) return null
	return (
		<span className={`nui-badge ${className ?? ''}`.trim()} aria-label={label ?? labels.badgeCount(count)}>
			{count > 99 ? '99+' : (displayCount ?? count)}
		</span>
	)
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'blocked'

/** 状態を表す小さなチップである。 */
export function Chip({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
	return (
		<span className="nui-chip" data-tone={tone}>
			{children}
		</span>
	)
}
