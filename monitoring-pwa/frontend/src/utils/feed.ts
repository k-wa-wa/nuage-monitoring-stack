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

export function formatResolutionDuration(firedAt?: string, resolvedAt?: string): string | null {
	if (!firedAt || !resolvedAt) return null
	const ms = new Date(resolvedAt).getTime() - new Date(firedAt).getTime()
	if (!(ms > 0)) return null
	const min = Math.floor(ms / 60000)
	if (min < 1) return `${Math.floor(ms / 1000)}秒で解決`
	if (min < 60) return `${min}分で解決`
	return `${Math.floor(min / 60)}時間${min % 60}分で解決`
}
