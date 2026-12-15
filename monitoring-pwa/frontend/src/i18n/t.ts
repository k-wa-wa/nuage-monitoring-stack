import {
	createT as createCoreT,
	useT as useCoreT,
	type IntlFormatter,
	type MessageIdOf,
	type TranslateFn
} from '@nuage/ui/intl'
import type { MessageArgs } from './generated/messageArgs'

export type MessageId = MessageIdOf<MessageArgs>
export type TFunction = TranslateFn<MessageArgs>

export function createT(intl: IntlFormatter): TFunction {
	return createCoreT<MessageArgs>(intl)
}

export function useT(): TFunction {
	return useCoreT<MessageArgs>()
}
