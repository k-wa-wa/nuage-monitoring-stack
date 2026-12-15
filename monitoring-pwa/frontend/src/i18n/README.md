# i18n 運用とキー命名規則

`monitoring-pwa/frontend` における翻訳カタログ（`src/i18n/locales/ja.json`、`en.json`）、型付き `t()` の使い方、型生成・検証の仕組みを定める。

## 使い方

### 基本の呼び出し

React コンポーネント・ページからは `useT()` を呼び出して `t()` を取得する。React 外（汎用ヘルパー等）では `IntlShape` を渡して `createT(intl)` を使う。

```tsx
const t = useT()

t('alerts.title')
t('alerts.filter.firing.countLabel', { count: firingCount })
```

- 文言の取得は `t()` だけを使う。`src/i18n/` の外で `formatMessage`・`defineMessages`・`defineMessage`・`FormattedMessage` を使うと `bun run i18n:verify` でエラーになる。
- 日付や時刻の書式付け（`intl.formatDate`、`intl.formatTime`、`intl.locale`）は文言ではないため、`useIntl()` を使ってよい。

### 値で ID を選ぶとき（対応表の書き方）

`string` 型を含む動的なキーの文字列組み立て（例: ``t(`alerts.${part}`)``）は型エラーになる。狭いリテラル和集合で組み立てた ID（例: `f: 'all' | 'firing' | 'resolved'` に対する ``t(`alerts.filter.${f}.empty`)``）は TypeScript 上でリテラル和集合に展開されるため型検査は通るが、コード上に完全なキーの文字列リテラルが現れないため `bun run i18n:verify` の未使用キー検査で落ちる。状態や種別ごとに文言を切り替えるときは、いずれの場合も `satisfies Record<X, MessageId>` で網羅性を検査した対応表を置き、引いてから `t()` に渡す。

```ts
const ALERT_EMPTY_MESSAGE_IDS = {
	all: 'alerts.filter.all.empty',
	firing: 'alerts.filter.firing.empty',
	resolved: 'alerts.filter.resolved.empty'
} as const satisfies Record<AlertFilter, MessageId>

t(ALERT_EMPTY_MESSAGE_IDS[filter])
```

- 選択結果がユニオン型になるとき、`t()` は候補すべての文言に足りる引数を要求する（引数の要らない候補だけなら引数なし、引数の要る候補が混ざるなら該当引数が必須になる）。

### 型生成と検査（`i18n:types` / `i18n:verify`）

1. 翻訳キーの追加・変更時は `ja.json` と `en.json` を更新し、`bun run i18n:types`（`@nuage/ui` が提供する CLI `nuage-i18n-types`）を実行して `src/i18n/generated/messageArgs.ts` を再生成し、コミットする。
   - 元のロケール（`ja.json`）の ICU 構文を `@formatjs/icu-messageformat-parser` で解析し、ID ごとの引数型を生成する（`plural`/`selectordinal`/`number` は `number`、`select` はリテラルユニオン（`other` があれば `string` を追加）、`date`/`time` は `Date | number`、その他 `{x}` は `string`、引数なしは `{}`、rich text タグはエラー）。
2. `bun run i18n:verify`（`@nuage/ui` が提供する CLI `nuage-i18n-verify`）は次の項目を検査する。
   - 全対応ロケールのカタログ存在・空文字禁止・ICU 構文
   - ロケール間のキー一致と ICU 引数構造一致
   - `src/**/*.{ts,tsx}`（カタログ・生成物を除く）の AST 文字列リテラル走査による未使用キーの不在
   - キーの辞書順および命名規則（`DEFAULT_KEY_NAMING_RULES`）
   - `src/i18n/generated/messageArgs.ts` が最新であること（不一致なら `nuage-i18n-types` を促す）
   - `src/i18n/` 外での `formatMessage`・`defineMessages`・`defineMessage`・`FormattedMessage` 未使用
3. `bun run typecheck`（`tsc -b`）は `tests/i18n.typecheck.ts` を含めて型検査し、`t()` の ID・引数契約を検証する。

### `@nuage/ui/intl` への共通化

汎用部分（`createT`・`useT`・型定義・`DEFAULT_KEY_NAMING_RULES`・`NuageI18nConfig`・型生成/検証 CLI）は `@nuage/ui`（v0.2.0）へ切り出し、`@nuage/ui/intl` の 1 つの入口と CLI（`nuage-i18n-types` / `nuage-i18n-verify`）に共通化した。

- `@nuage/ui/intl`: `createT`・`useT`・型定義・既定命名規則を提供する入口。`createT` は `@formatjs/intl` の `IntlShape` でも動作する。
- `nuage-i18n.config.mjs`: アプリ固有の設定ファイル。`src/types/i18n.ts` の `SUPPORTED_LOCALES` / `DEFAULT_LOCALE` を読み、カタログや生成先のパスを CLI へ渡す。
- `src/i18n/t.ts`・`src/i18n/useT.ts`: 生成された `MessageArgs` に `@nuage/ui/intl` の `createT`・`useT` を束縛して公開するアプリ側ラッパー。
- `src/i18n/locales/*.json`・`src/i18n/catalogs.ts`・`src/i18n/I18nProvider.tsx`・`src/i18n/errors.ts`・`src/i18n/uiLabels.ts`・`src/i18n/channelNotifications.ts`: アプリ固有のカタログと解決ロジック。

---

## キー命名規則

キーは最大 4 階層とし、各階層は lowerCamel（`^[a-z][a-zA-Z0-9]*$`）で書く。

```text
<スコープ>.<区画>.<状態>.<項目>
```

| 階層 | 必須か | 内容 | 例 |
|---|---|---|---|
| スコープ | 必須 | 画面、シェル、または画面をまたいで使う部品 | `alerts`, `settings`, `channelNav`, `message` |
| 区画 | 任意 | タブ、セグメント、セクション、ダイアログ、サブビュー。区画が 1 つしかなければ省く | `filter`, `account`, `notifications`, `logout` |
| 状態 | 任意 | 区画の状態や種類の違い | `firing`, `dm`, `confirm`, `off` |
| 項目 | 必須 | 役割を表す語で終える | `title`, `label`, `ariaLabel`, `empty` |

## 項目の語彙

末尾の階層は、次の役割を表す語彙で終える。

- `title`: 画面・セクション・モーダル・リストグループ等の見出し
- `subtitle`: サブタイトル・副題
- `label`: 画面に出る操作要素（ボタン・リンク・トグル項目・ラジオ選択肢等）の名前
- `ariaLabel`: 画面に出ない読み上げ用の名前（`aria-label`、`IconButton` の `label`、`title` 属性等）
- `placeholder`: 入力欄のプレースホルダー
- `description`: 設定選択肢や機能の補足説明
- `note`: 注記・フッター・注意書き
- `empty`: 一覧や検索結果が空のときの文言
- `toast`: トースト通知の文言
- `alt`: 画像の代替テキスト
- `text`: 上記以外の地の文（イントロ文・ステータス表記・エラー接頭辞・経過時間等）

同じ区画に同じ役割の項目が複数あるときは、`sendTestLabel` や `openThreadLabel` のように `<対象><役割>` の形にする（役割語を大文字始まりの接尾辞にする）。

## スコープの一覧

各画面・シェル・部品とスコープの対応は次のとおりである。

### 画面

- `login`: `src/pages/LoginPage.tsx`
- `alerts`: `src/pages/AlertsPage.tsx`
- `notifications`: `src/pages/NotificationsPage.tsx`
- `channel`: `src/pages/ChannelPage.tsx`
- `thread`: `src/pages/ThreadPage.tsx`
- `settings`: `src/pages/SettingsPage.tsx`

### シェル

- `app`: `src/App.tsx`（ナビゲーションと空ペイン）

### 部品

- `channelNav`: `src/components/ChannelNav.tsx`
- `channelDetails`: `src/components/ChannelDetailsModal.tsx`
- `composer`: `src/components/Composer.tsx`
- `message`: `src/components/MessageRow.tsx`、`src/components/SlackRichText.tsx`、`src/components/ImageLightbox.tsx`、`src/components/NewMessagesButton.tsx`
- `feed`: `src/components/ThreadFeedList.tsx`
- `notificationDetail`: `src/components/NotificationDetailPanel.tsx`

## 横断の名前空間

画面・部品をまたぐ横断的な名前空間は別の形を許し、末尾の項目語彙は問わない。各階層は lowerCamel とし、4 階層以内とする。

- `common.<語>` / `common.<群>.<語>`: 2 つ以上の画面・部品で同じ意味に使う語
- `error.<領域>.<コード>`: アプリエラーメッセージ（`AppErrorCode` に対応）
- `ui.<NuageUILabels のキー>`: `@nuage/ui` 共通ラベル
- `locale.name.<コード>`: 表示言語名

## 運用原則

- **同じ意味の文言は 1 つのキーにまとめる**: 画面や部品ごとに複製しない。逆に、字面が同じでも文脈や意味が異なるものは分ける。
- **辞書順の維持と機械検査**: カタログのキーは辞書順で並べる。規則への適合は `bun run i18n:verify`（`nuage-i18n-verify`）で自動検査する。
- **全ロケール同一構成**: `ja.json` と `en.json` は同じキー集合・構造を持つ。

## 例

- 2 階層（区画・状態なし）: `alerts.title`, `login.submitLabel`, `composer.sendAriaLabel`
- 3 階層（区画あり）: `channel.composer.placeholder`, `settings.account.nameLabel`, `channelDetails.notifications.modeTitle`
- 4 階層（区画・状態あり）: `alerts.filter.firing.countLabel`, `channel.timeline.dm.introText`, `settings.logout.confirm.note`
- 横断: `common.loading`, `common.alertStatus.firing`, `error.push.unsupported`, `ui.close`, `locale.name.ja`
