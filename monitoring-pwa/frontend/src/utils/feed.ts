// 本文 (Markdown) の 1 行目を見出し、残りを本文として、記号を落として出す
export function summarizeFeedMessage(text: string): { title: string; body: string } {
	const plain = (t: string) =>
		t
			.replace(/<[^>]+>/g, '')
			.replace(/[*_~`]/g, '')
			.replace(/^\s*[🔥✅]\s*/u, '')
			.replace(/^\[(firing|resolved)\]\s*/, '')
			.trim()
	const lines = text.split('\n').map(plain).filter(Boolean)
	return { title: lines[0] ?? '', body: lines.slice(1).join(' ') }
}

export type ResolutionDuration =
	| { unit: 'seconds'; seconds: number }
	| { unit: 'minutes'; minutes: number }
	| { unit: 'hours_minutes'; hours: number; minutes: number }

export function parseResolutionDuration(firedAt?: string, resolvedAt?: string): ResolutionDuration | null {
	if (!firedAt || !resolvedAt) return null
	const ms = new Date(resolvedAt).getTime() - new Date(firedAt).getTime()
	if (!(ms > 0)) return null
	const min = Math.floor(ms / 60000)
	if (min < 1) return { unit: 'seconds', seconds: Math.floor(ms / 1000) }
	if (min < 60) return { unit: 'minutes', minutes: min }
	return { unit: 'hours_minutes', hours: Math.floor(min / 60), minutes: min % 60 }
}

export function formatResolutionDuration(firedAt?: string, resolvedAt?: string): string | null {
	const d = parseResolutionDuration(firedAt, resolvedAt)
	if (!d) return null
	if (d.unit === 'seconds') return `${d.seconds}秒で解決`
	if (d.unit === 'minutes') return `${d.minutes}分で解決`
	return `${d.hours}時間${d.minutes}分で解決`
}
