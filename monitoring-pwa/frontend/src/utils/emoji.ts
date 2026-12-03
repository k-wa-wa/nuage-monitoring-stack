// リアクションの名前 (Slack の絵文字名) から絵文字への対応表。bot がよく使う名前だけを持つ
const EMOJI_BY_NAME: Record<string, string> = {
	eyes: '👀',
	white_check_mark: '✅',
	heavy_check_mark: '✔️',
	x: '❌',
	'+1': '👍',
	thumbsup: '👍',
	'-1': '👎',
	thumbsdown: '👎',
	hourglass_flowing_sand: '⏳',
	hourglass: '⌛',
	warning: '⚠️',
	rotating_light: '🚨',
	fire: '🔥',
	tada: '🎉',
	pray: '🙏',
	ok_hand: '👌',
	heart: '❤️',
	thinking_face: '🤔',
	rocket: '🚀',
	memo: '📝',
	bulb: '💡',
	question: '❓',
	exclamation: '❗'
}

// 表にない名前は Slack の書き方 (:name:) のまま返す
export function reactionEmoji(name: string): string {
	return Object.hasOwn(EMOJI_BY_NAME, name) ? EMOJI_BY_NAME[name] : `:${name}:`
}
