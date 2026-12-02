const formatterCache = new Map<string, Intl.DateTimeFormat>()

function getFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
	const key = `${locale}:${JSON.stringify(options)}`
	let fmt = formatterCache.get(key)
	if (!fmt) {
		fmt = new Intl.DateTimeFormat(locale, options)
		formatterCache.set(key, fmt)
	}
	return fmt
}

// 通知履歴のタイムスタンプ表示（日付+時刻）を生成する。
export const formatHistoryTimestamp = (isoString: string, locale = 'ja-JP') => {
	const date = new Date(isoString)
	const dateStr = date.toLocaleDateString(locale, { month: '2-digit', day: '2-digit' })
	const timeStr = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
	return `${dateStr} ${timeStr}`
}

// formatMessageTime はメッセージ行の時刻を Slack と同じく短く出す。
// 今日なら「14:05」、今年なら「11/26 14:05」(英語は "Nov 26, 2:05 PM")、それより前は年付き。
// timeOnly は連続投稿の左端に出す時刻用で、常に時刻だけを返す。
export const formatMessageTime = (
	isoString: string,
	timeOnly = false,
	now: Date = new Date(),
	locale = 'ja'
) => {
	const d = new Date(isoString)
	if (isNaN(d.getTime())) return ''
	const isJa = locale.startsWith('ja')
	const hourOption = isJa ? '2-digit' : 'numeric'
	if (timeOnly) {
		return getFormatter(locale, { hour: hourOption, minute: '2-digit' }).format(d)
	}
	const sameDay =
		d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
	if (sameDay) {
		return getFormatter(locale, { hour: hourOption, minute: '2-digit' }).format(d)
	}
	const monthOption = isJa ? 'numeric' : 'short'
	if (d.getFullYear() === now.getFullYear()) {
		return getFormatter(locale, {
			month: monthOption,
			day: 'numeric',
			hour: hourOption,
			minute: '2-digit'
		}).format(d)
	}
	return getFormatter(locale, {
		year: 'numeric',
		month: monthOption,
		day: 'numeric',
		hour: hourOption,
		minute: '2-digit'
	}).format(d)
}

// dayKey は日付の区切り線を入れるための日単位のキーを返す。
export const dayKey = (isoString: string) => {
	const d = new Date(isoString)
	return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export type DayLabelPart =
	| { kind: 'today' }
	| { kind: 'yesterday' }
	| { kind: 'same_year'; date: Date }
	| { kind: 'other_year'; date: Date }

export const classifyDayLabel = (isoString: string, now: Date = new Date()): DayLabelPart => {
	const d = new Date(isoString)
	const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
	const diffDays = Math.round((start(now) - start(d)) / 86400000)
	if (diffDays === 0) return { kind: 'today' }
	if (diffDays === 1) return { kind: 'yesterday' }
	if (d.getFullYear() === now.getFullYear()) return { kind: 'same_year', date: d }
	return { kind: 'other_year', date: d }
}

// formatDayLabel は日付の区切り線に出す文字列を返す (「今日」「昨日」「11月24日 (月)」)。
export const formatDayLabel = (isoString: string, now: Date = new Date(), locale = 'ja') => {
	const part = classifyDayLabel(isoString, now)
	if (part.kind === 'today') return '今日'
	if (part.kind === 'yesterday') return '昨日'
	if (part.kind === 'same_year') {
		return getFormatter(locale, { month: 'long', day: 'numeric', weekday: 'short' }).format(part.date)
	}
	return getFormatter(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(part.date)
}
