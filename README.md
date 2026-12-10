# dsh-approval-reply

DSH web plugin: **a writing desk beside Allow/Reject**. While a tool approval is pending, write what should happen instead. The text is sent to the model as your instruction, and the pending call is still rejected.

> Experimental, for DSH 0.2.2-rc.3. It does not change the Host approval vocabulary or Auto review's risk decisions.

## Why

Approval cards offer only allow/reject. The common intent is "not like that — do it this way", which currently costs a rejection plus a separate message, and the model only sees `the user rejected tool "..."`.

With this plugin, a floating panel appears beside the approval card while one is pending (an approval takes over the composer and hides its whole fallback subtree, so the panel is a Conversation frame layer, not a composer dock):

- write the instruction (for example, "do not write that remote directory; work on the local copy first");
- press **Reply and reject** or ⌘/Ctrl+Enter: the text goes to the Host, which injects it through `agent.steer()` as a `user` message, and only then rejects the call through the normal approval channel;
- press **Reject only** for the plain rejection;
- the original card keeps working.

## Safety

- The plugin cannot allow a call: it only calls the browser-side `PendingApproval.answer("rejected")`.
- A reply reaches only the Session that owns the pending call: the Host resolves by `callId` and verifies `sessionId`, failing closed.
- The text is framed as "the user did not approve this call; this is the replacement scope; do not retry it as-is".
- The HTTP route passes `ctx.connection.requestRejection(req)` and caps text at 8000 characters.
- Auto review `high` risk still always denies; the reply only steers the next step after a rejection.

## Install

```bash
dsh plugin --profile desktop add github:ZenithJoyH/dsh-approval-reply
```

Restart the application afterwards so the new Client bundle loads.

## Limits

- Exact matching needs a `callId`; askers without one fall back to the Session's latest pending approval, which is ambiguous under concurrency.
- The injection happens before the rejection; a cancellation in between still leaves the instruction visible.
- Community plugin, not an upstream implementation. Upstream support needs the `ApprovalOutcome` and audit changes discussed in DSH discussion #13666.
