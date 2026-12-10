# dsh-approval-reply

DSH Web 插件：**审批时不只有「允许一次 / 拒绝」，还可以写一段说明**。说明会以你的身份发给模型，同时本次调用仍然被拒绝。

> 实验插件，面向 DSH 0.2.2-rc.3。它不修改 Host 的审批词表，也不改变 Auto review 的风险判定。

## 它解决什么

Auto review 或权限审批拒绝一个调用时，卡片只给两个按钮。实际场景常常是「不行，但你按这个范围重做」——现在只能先拒绝，再单独发一条消息，模型只看到 `the user rejected tool "..."`，修正意图丢了一半。

装上本插件后，审批挂起期间审批卡片下方会出现一个附言面板（审批会接管输入框并隐藏其整个 fallback 子树，所以面板挂在 Conversation 框架层而不是 composer dock）：

- 写入要求（例如「不要写远端那个目录，先只处理本地副本」）；
- 点「回复并拒绝」或 ⌘/Ctrl+Enter：文字先送到 Host，Host 用 `agent.steer()` 注入为一条 `user` 来源消息，然后才通过正常审批通道拒绝本次调用；
- 点「仅拒绝」：等价于原来的拒绝按钮；
- 原审批卡片仍然存在，允许/拒绝行为不变。

## 安全边界

- 插件**无法放行**任何调用：它只调用浏览器侧 `PendingApproval.answer("rejected")`，与点「拒绝」是同一条路径。
- 回复只会送到**当前挂起的那个调用所属的 Session**：Host 用 `callId` 定位，且校验 `sessionId` 一致，不匹配直接 400。
- 回复文本带固定框架，明确「用户没有批准这个调用，这是替代范围，不要原样重试」，避免模型误读为批准。
- HTTP 路由走 `ctx.connection.requestRejection(req)` 的 Host/Origin + 浏览器会话校验；文本长度上限 8000 字符。
- Auto review 的 `high` 风险仍然强制拒绝，回复只影响拒绝后的下一步指令。

## 安装

```bash
dsh plugin --profile desktop add github:ZenithJoyH/dsh-approval-reply
```

安装后重启应用（新的 Client bundle 需要重新加载）。

## 已知限制

- 只有带 `callId` 的审批才能精确匹配；没有 `callId` 的 asker 会退化为该 Session 最近一次挂起审批，多个并发审批时不保证精确。
- 文字注入发生在拒绝之前；如果审批在注入后、拒绝前被取消，模型仍会看到这条说明。
- 这是社区插件，不是上游实现。上游若要正式支持，需要扩展 `ApprovalOutcome` 词表与审计事件（见 DSH 讨论 #13666）。
