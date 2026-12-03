import type { IntlShape } from 'react-intl'
import type { AppError } from '../types/i18n'
import { errorMessages } from './messages'

export function formatAppError(intl: IntlShape, error: AppError | string | null | undefined): string | null {
	if (!error) return null
	if (typeof error === 'string') return error
	const descriptor = errorMessages[error.code]
	return intl.formatMessage(descriptor, {
		status: error.status ?? 0,
		detail: error.detail ?? ''
	})
}
