import {
	createT as createCoreT,
	useT as useCoreT,
	type IntlFormatter,
	type MessageIdOf,
	type TranslateFn
} from '@nuage/ui/intl'
import type { MessageArgs } from './generated/messageArgs'

// 動的キー組み立て（例: `alerts.filter.${f}.empty`）はリテラル和集合なら型検査を通るが、
// nuage-i18n-verify の未使用キー検査で落ちるため、値で ID を選ぶときは
// `satisfies Record<X, MessageId>` の対応表を置き、引いてから t() に渡す。
export type MessageId = MessageIdOf<MessageArgs>
export type TFunction = TranslateFn<MessageArgs>

export function createT(intl: IntlFormatter): TFunction {
	return createCoreT<MessageArgs>(intl)
}

// 文言取得は t() のみを使う（src/i18n/ 外での直接の react-intl API 使用は nuage-i18n-verify で禁止）。
// 日付・時刻の書式付け（intl.formatDate / formatTime / intl.locale）は文言ではないため useIntl() を使ってよい。
export function useT(): TFunction {
	return useCoreT<MessageArgs>()
}
