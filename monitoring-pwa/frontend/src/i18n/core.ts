export type MessageArgsMap = Record<string, Record<string, unknown>>

export interface IntlFormatter {
	formatMessage(
		descriptor: { id: string },
		values?: Record<string, string | number | boolean | Date | null | undefined>
	): unknown
}

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never

export type MessageIdOf<TArgs extends MessageArgsMap> = keyof TArgs & string

type ArgsOf<TArgs extends MessageArgsMap, K extends MessageIdOf<TArgs>> = UnionToIntersection<
	K extends MessageIdOf<TArgs> ? TArgs[K] : never
>

export type TranslateArgs<TArgs extends MessageArgsMap, K extends MessageIdOf<TArgs>> =
	{} extends ArgsOf<TArgs, K>
		? []
		: [values: { [P in keyof ArgsOf<TArgs, K>]: ArgsOf<TArgs, K>[P] }]

export type TranslateFn<TArgs extends MessageArgsMap> = <const K extends string>(
	id: [K] extends [MessageIdOf<TArgs>] ? K : MessageIdOf<TArgs>,
	...args: [NoInfer<K>] extends [MessageIdOf<TArgs>] ? TranslateArgs<TArgs, NoInfer<K> & MessageIdOf<TArgs>> : []
) => string

export function createT<TArgs extends MessageArgsMap>(intl: IntlFormatter): TranslateFn<TArgs> {
	return (id, ...args) => {
		const values = args[0] as Record<string, string | number | boolean | Date | null | undefined> | undefined
		return String(intl.formatMessage({ id }, values))
	}
}
