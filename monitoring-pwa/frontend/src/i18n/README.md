# i18n キー命名規則

`monitoring-pwa/frontend` における翻訳カタログ（`src/i18n/locales/ja.json`、`en.json`）および `defineMessages` のキー命名規則を定める。

## 基本の形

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
- **辞書順の維持と機械検査**: カタログのキーは辞書順で並べる。規則への適合は `bun run i18n:verify`（`scripts/i18n-verify.mjs`）で自動検査する。
- **全ロケール同一構成**: `ja.json` と `en.json` は同じキー集合・構造を持つ。

## 例

- 2 階層（区画・状態なし）: `alerts.title`, `login.submitLabel`, `composer.sendAriaLabel`
- 3 階層（区画あり）: `channel.composer.placeholder`, `settings.account.nameLabel`, `channelDetails.notifications.modeTitle`
- 4 階層（区画・状態あり）: `alerts.filter.firing.countLabel`, `channel.timeline.dm.introText`, `settings.logout.confirm.note`
- 横断: `common.loading`, `common.alertStatus.firing`, `error.push.unsupported`, `ui.close`, `locale.name.ja`
