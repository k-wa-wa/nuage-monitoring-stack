import { useMemo } from 'react'
import { useIntl } from 'react-intl'
import { createT, type TFunction } from './t'

export function useT(): TFunction {
	const intl = useIntl()
	return useMemo(() => createT(intl), [intl])
}
