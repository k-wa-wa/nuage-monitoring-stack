import { createIntl as createCoreIntl, createIntlCache } from '@formatjs/intl'
import { createT as createCoreT, useT as useCoreT, type IntlFormatter } from '@nuage/ui/intl'
import type { IntlShape as ReactIntlShape } from 'react-intl'
import type { MessageArgs } from '../src/i18n/generated/messageArgs'
import { createT, type MessageId, type TFunction } from '../src/i18n/t'
import { useT } from '../src/i18n/useT'

// @formatjs/intl の IntlShape（React 非依存）と react-intl の IntlShape の両方で createT が使えることを検証する
export function verifyIntlInteroperability(reactIntl: ReactIntlShape): TFunction[] {
	const coreIntl = createCoreIntl({ locale: 'ja', messages: {} }, createIntlCache())
	return [createT(coreIntl), createT(reactIntl), createCoreT<MessageArgs>(coreIntl)]
}

// アプリ側 MessageArgs に束縛した useT() と @nuage/ui/intl の useT<MessageArgs>() の型契約を検証する
export function UseTContractProbe(): string {
	const t = useT()
	const coreT = useCoreT<MessageArgs>()
	// @ts-expect-error 存在しない ID は型エラー
	t('alerts.doesNotExist')
	// @ts-expect-error 必須引数の渡し忘れは型エラー
	coreT('alerts.filter.firing.countLabel')
	return t('alerts.title')
}

// 依頼書の型テスト表（12 ケース）をアプリ固有の MessageArgs に対して検証する
export function verifyAppMessageTypeContracts(t: TFunction, flag: boolean, part: string): void {
	// 1. 引数不要の ID
	const title: string = t('alerts.title')
	void title

	// 2. 引数ありの ID
	t('alerts.filter.firing.countLabel', { count: 3 })

	// 3. 存在しない ID
	// @ts-expect-error 存在しない ID は型エラー
	t('alerts.doesNotExist')

	// 4. 引数の渡し忘れ
	// @ts-expect-error 必須引数の渡し忘れは型エラー
	t('alerts.filter.firing.countLabel')

	// 5. 引数の型違い
	// @ts-expect-error count は number であり string は不可
	t('alerts.filter.firing.countLabel', { count: '3' })

	// 6. 引数の名前違い
	// @ts-expect-error 引数名が誤っているため型エラー
	t('alerts.filter.firing.countLabel', { total: 3 })

	// 7. 余分な引数
	// @ts-expect-error 定義外の余分なプロパティは型エラー
	t('alerts.filter.firing.countLabel', { count: 3, extra: true })

	// 8. 引数の要らない文言に引数を渡す
	// @ts-expect-error 引数不要の ID に空オブジェクトを渡すのは型エラー
	t('alerts.title', {})
	// @ts-expect-error 引数不要の ID に引数を渡すのは型エラー
	t('alerts.title', { count: 1 })

	// 9. 値で選んだ ID（和集合）で、引数の要る文言が混ざっているのに渡さない
	const mixedId: 'alerts.title' | 'alerts.filter.firing.countLabel' = flag
		? 'alerts.title'
		: 'alerts.filter.firing.countLabel'
	// @ts-expect-error 引数が必要な候補が含まれるため引数なしは型エラー
	t(mixedId)

	// 10. 文字列（string 型）を組み立てた ID
	// 注: 狭いリテラル和集合の組み立ては型としては和集合に展開されるため通り、i18n:verify の未使用キー検査で落ちる
	const dynamicId = `alerts.${part}`
	// @ts-expect-error 動的に組み立てた string 型 ID は型エラー
	t(dynamicId)

	// 11. 値で選んだ ID に、全部の文言に足りる引数を渡す
	t(mixedId, { count: 3 })

	const multiArgUnion: 'error.auth.http' | 'error.push.checkFailed' = flag
		? 'error.auth.http'
		: 'error.push.checkFailed'
	t(multiArgUnion, { status: '500', detail: 'timeout' })
	// @ts-expect-error 片方の候補の引数 detail が足りないため型エラー
	t(multiArgUnion, { status: '500' })

	// 12. 値で選んだ ID が、引数の要らない文言だけ
	const noArgUnion = (flag ? 'alerts.filter.all.empty' : 'alerts.filter.resolved.empty') satisfies MessageId
	t(noArgUnion)
	// @ts-expect-error 引数不要の和集合に引数を渡すのは型エラー
	t(noArgUnion, { count: 1 })
}

// select / date / time を含む @nuage/ui/intl の createT 型検証
type SampleArgs = {
	'sample.selectStrict': { kind: 'alert' | 'dm' }
	'sample.selectWithOther': { kind: 'alert' | 'dm' | string }
	'sample.when': { at: Date | number }
}

export function verifyCoreGenericContracts(intl: IntlFormatter): void {
	const t = createCoreT<SampleArgs>(intl)
	t('sample.selectStrict', { kind: 'alert' })
	// @ts-expect-error select のリテラル外（other なし）は型エラー
	t('sample.selectStrict', { kind: 'unknown' })

	t('sample.selectWithOther', { kind: 'custom' })
	t('sample.when', { at: new Date() })
	t('sample.when', { at: Date.now() })
	// @ts-expect-error Date | number に string は不可
	t('sample.when', { at: '2026-12-15' })
}
