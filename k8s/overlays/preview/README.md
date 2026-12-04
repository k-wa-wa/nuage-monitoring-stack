# preview 環境

open な PR 1本につき 1環境を `nuage-monitoring-stack-pr-<N>` namespace に自動で立ち上げる。
PR を立てれば生え、close/merge すれば namespace ごと消える。

対象は monitoring-pwa（frontend / backend）だけで、監視スタック本体は prod のものを見る。

- URL: `https://monitoring-pr-<N>.wpcapp.net`

![prod / preview 比較](./preview-vs-prod.drawio.svg)

## 運用上の注意

- フォーク PR には手動で `preview` ラベルを付けない。`.github/workflows/auto-preview-label.yml` は `pull_request` トリガーで動作するため、外部フォークからの PR では `GITHUB_TOKEN` に書き込み権限が付かずジョブがスキップされる。手動で `preview` ラベルを付与すると、その後の作者による追加 push（`synchronize`）でもラベルの自動解除が行われず、Argo CD の preview ApplicationSet が信頼していない変更を同期対象にし続ける（ApplicationSet 側でのフォーク PR 除外も別途検討対象）。
