import { createT as createCoreT, type IntlFormatter, type MessageIdOf, type TranslateFn } from './core'
import type { MessageArgs } from './generated/messageArgs'

export type MessageId = MessageIdOf<MessageArgs>
export type TFunction = TranslateFn<MessageArgs>

export function createT(intl: IntlFormatter): TFunction {
	return createCoreT<MessageArgs>(intl)
}
