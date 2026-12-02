import { createContext, useContext, useId, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Skeleton } from './Skeleton'
import { Spinner } from './Spinner'

const ListRadioGroupContext = createContext<string | undefined>(undefined)

interface ListChromeProps {
	title?: ReactNode
	footer?: ReactNode
	loading?: boolean
	listRole: 'list' | 'radiogroup'
	children: ReactNode
}

function ListChrome({ title, footer, loading = false, listRole, children }: ListChromeProps) {
	const titleId = useId()
	return (
		<section className="nui-list-section" aria-busy={loading || undefined}>
			{title || loading ? (
				<div className="nui-list-header">
					{title ? (
						<h2 id={titleId} className="nui-list-title">
							{title}
						</h2>
					) : null}
					{loading ? <Spinner size={12} /> : null}
				</div>
			) : null}
			<div
				className="nui-list"
				role={listRole}
				aria-labelledby={listRole === 'radiogroup' && title ? titleId : undefined}
			>
				{children}
			</div>
			{footer ? <p className="nui-list-footer">{footer}</p> : null}
		</section>
	)
}

interface ListItemInnerProps {
	title?: ReactNode
	subtitle?: ReactNode
	start?: ReactNode
	end?: ReactNode
	chevron?: boolean
	loading?: boolean
	showSpinnerWhenLoading?: boolean
}

function ListItemInner({
	title,
	subtitle,
	start,
	end,
	chevron,
	loading = false,
	showSpinnerWhenLoading = false
}: ListItemInnerProps) {
	const endContent = loading
		? end !== undefined
			? <Skeleton width={48} height={14} />
			: showSpinnerWhenLoading
				? <Spinner size={14} />
				: null
		: end
	const titleContent =
		title !== undefined && title !== null && title !== '' ? (
			title
		) : loading ? (
			<Skeleton width="60%" height={14} />
		) : null
	return (
		<>
			{start ? <span className="nui-list-item-start">{start}</span> : null}
			<span className="nui-list-item-body">
				<span className="nui-list-item-title">{titleContent}</span>
				{subtitle ? <span className="nui-list-item-subtitle">{subtitle}</span> : null}
			</span>
			{endContent ? <span className="nui-list-item-end">{endContent}</span> : null}
			{chevron ? <ChevronRight className="nui-list-item-chevron" size={16} aria-hidden="true" /> : null}
		</>
	)
}

/** 見出しの付いた、角の丸いひとまとまりのリストである。 */
export function ListSection({
	title,
	footer,
	loading = false,
	children
}: {
	title?: ReactNode
	footer?: ReactNode
	loading?: boolean
	children: ReactNode
}) {
	return (
		<ListChrome title={title} footer={footer} loading={loading} listRole="list">
			{children}
		</ListChrome>
	)
}

/** 見出しの付いた、角の丸いひとまとまりのラジオ選択グループである。 */
export function ListRadioGroup({
	title,
	footer,
	loading = false,
	name,
	children
}: {
	title?: ReactNode
	footer?: ReactNode
	loading?: boolean
	/** ラジオグループ名。未指定時はコンポーネントごとに一意の名前を割り当てる */
	name?: string
	children: ReactNode
}) {
	const generatedName = useId()
	const groupName = name ?? `nui-radio-${generatedName}`
	return (
		<ListChrome title={title} footer={footer} loading={loading} listRole="radiogroup">
			<ListRadioGroupContext.Provider value={groupName}>{children}</ListRadioGroupContext.Provider>
		</ListChrome>
	)
}

interface ListItemProps {
	title?: ReactNode
	subtitle?: ReactNode
	start?: ReactNode
	end?: ReactNode
	/** 右端に「>」を出す (押すと別の画面へ移る項目) */
	chevron?: boolean
	/** 移り先 (react-router の Link になる) */
	to?: string
	onClick?: () => void
	disabled?: boolean
	/** 値部分やタイトルの未取得状態・処理中を示す */
	loading?: boolean
	/** 未読などで強調する */
	emphasized?: boolean
	selected?: boolean
	className?: string
}

/** リストの 1 行である。to か onClick があれば押せる行になる。 */
export function ListItem({
	title,
	subtitle,
	start,
	end,
	chevron,
	to,
	onClick,
	disabled = false,
	loading = false,
	emphasized,
	selected,
	className
}: ListItemProps) {
	const inner = (
		<ListItemInner
			title={title}
			subtitle={subtitle}
			start={start}
			end={end}
			chevron={chevron}
			loading={loading}
			showSpinnerWhenLoading={Boolean(onClick)}
		/>
	)
	const interactive = Boolean((to || onClick) && !disabled)
	const props = {
		className: `nui-list-item ${interactive ? 'nui-pressable' : ''} ${className ?? ''}`.trim(),
		'data-emphasized': emphasized ? 'true' : 'false',
		'data-selected': selected ? 'true' : 'false',
		'data-loading': loading ? 'true' : 'false',
		'aria-busy': loading || undefined,
		role: 'listitem' as const
	}
	if (to && !disabled) {
		return (
			<Link to={to} {...props} aria-current={selected ? 'page' : undefined}>
				{inner}
			</Link>
		)
	}
	if (onClick) {
		return (
			<button type="button" onClick={onClick} disabled={disabled || loading} {...props}>
				{inner}
			</button>
		)
	}
	return <div {...props}>{inner}</div>
}

interface ListRadioItemProps {
	title: ReactNode
	subtitle?: ReactNode
	start?: ReactNode
	end?: ReactNode
	value?: string
	checked: boolean
	onChange: () => void
	disabled?: boolean
	loading?: boolean
	className?: string
}

/** `ListRadioGroup` 内のラジオ選択肢の 1 行である。ネイティブの radio 入力で Tab 停止と矢印キー操作を担う。 */
export function ListRadioItem({
	title,
	subtitle,
	start,
	end,
	value,
	checked,
	onChange,
	disabled = false,
	loading = false,
	className
}: ListRadioItemProps) {
	const contextName = useContext(ListRadioGroupContext)
	const fallbackName = useId()
	const groupName = contextName ?? `nui-radio-${fallbackName}`
	const unavailable = disabled || loading
	return (
		<label
			className={`nui-list-item ${unavailable ? '' : 'nui-pressable'} ${className ?? ''}`.trim()}
			data-selected={checked ? 'true' : 'false'}
			data-loading={loading ? 'true' : 'false'}
			aria-busy={loading || undefined}
		>
			<input
				type="radio"
				className="nui-list-radio-input"
				name={groupName}
				value={value}
				checked={checked}
				disabled={unavailable}
				onChange={onChange}
			/>
			<ListItemInner
				title={title}
				subtitle={subtitle}
				start={start}
				end={end}
				loading={loading}
				showSpinnerWhenLoading
			/>
		</label>
	)
}
