# dsh-approval-reply

[中文说明](README.zh.md)

Send an optional instruction after a native DSH approval card closes. DSH handles the decision. The plugin never answers the request or infers its outcome.

1. Handle the request on the native card.
2. When the composer returns, enter a message and click **Send follow-up**, or click **Dismiss**.
3. DSH queues the instruction in the same session. The form closes on success and keeps the draft on failure so you can retry.

The message cannot undo an action that already ran. Switching sessions or receiving another approval clears the draft. The plugin never retries automatically.

Verified with DSH 0.4.0-alpha.1. Run `npm test` for local regression tests.
