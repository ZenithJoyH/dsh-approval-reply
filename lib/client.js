// dsh-approval-reply — browser half, hand-written in the dsh client-bundle format.
//
// While a tool approval is pending, a small panel offers a third
// option beside allow/reject: write what should happen instead. The text is
// posted to the Host, which steers the same agent, and only then is the pending
// call rejected through the normal approval channel. Nothing here can allow a
// call.
//
// The panel is a layer around the Conversation frame, not a composer dock: an
// approval takes over the composer and hides its whole fallback subtree, so a
// dock would be invisible exactly when it is needed.
window.__ModuleLoader__.load({
	id: "dsh-approval-reply",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const react = require("react");

		const NS = "approvalReply";
		const ENDPOINT = "/plugin/approval-reply/reply";
		const MAX_TEXT_CHARS = 8000;
		const SESSION_ATTR = "[data-conversation-session]";

		const zh = {
			"panel.title": "改为说明你的要求",
			"panel.hint": "不会执行这次调用；这段文字会作为你的指令发给模型。",
			"panel.placeholder": "例如：不要写远端那个目录，先只处理本地副本。",
			"panel.send": "回复并拒绝",
			"panel.reject": "仅拒绝",
			"panel.busy": "发送中…",
			"panel.empty": "先写一点说明，或直接点「仅拒绝」。",
			"panel.failed": "说明没有发出去：{message}",
			"panel.tool": "待审批：{tool}"
		};
		const en = {
			"panel.title": "Reply with an instruction instead",
			"panel.hint": "The call will not run; this text is sent to the model as your instruction.",
			"panel.placeholder": "For example: do not write that remote directory, work on the local copy first.",
			"panel.send": "Reply and reject",
			"panel.reject": "Reject only",
			"panel.busy": "Sending…",
			"panel.empty": "Write an instruction first, or press Reject only.",
			"panel.failed": "The instruction was not delivered: {message}",
			"panel.tool": "Pending: {tool}"
		};

		function format(template, values) {
			return String(template).replace(/\{(\w+)\}/g, (whole, key) =>
				Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole);
		}

		function useStoreSelector(subscribe, getSnapshot) {
			if (typeof react.useSyncExternalStore === "function") {
				return react.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
			}
			const [value, setValue] = react.useState(getSnapshot);
			react.useEffect(() => subscribe(() => setValue(getSnapshot())), [subscribe, getSnapshot]);
			return value;
		}

		function installStyles() {
			if (document.getElementById("dsh-approval-reply-style") !== null) return;
			const style = document.createElement("style");
			style.id = "dsh-approval-reply-style";
			style.textContent = [
				".dsh-approval-reply-layer{display:contents}",
				".dsh-approval-reply{align-self:center;flex:0 1 auto;box-sizing:border-box;max-height:38vh;overflow:auto;margin:4px 0 8px;display:flex;flex-direction:column;gap:8px;width:min(680px,calc(100% - 32px));padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 8px 28px rgba(0,0,0,.16))}",
				".dsh-approval-reply__head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}",
				".dsh-approval-reply__title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}",
				".dsh-approval-reply__tool{font-size:12px;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}",
				".dsh-approval-reply__hint{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);margin:0}",
				".dsh-approval-reply__input{width:100%;min-height:64px;resize:vertical;padding:8px 10px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;box-sizing:border-box}",
				".dsh-approval-reply__input::placeholder{color:var(--dsw-alias-markdown-placeholder)}",
				".dsh-approval-reply__input:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}",
				".dsh-approval-reply__row{display:flex;align-items:center;gap:8px;justify-content:flex-end}",
				".dsh-approval-reply__error{font-size:12px;color:var(--dsw-alias-state-error-primary);margin-right:auto}",
				".dsh-approval-reply__button{appearance:none;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;padding:6px 12px;cursor:pointer}",
				".dsh-approval-reply__button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
				".dsh-approval-reply__button:disabled{opacity:.5;cursor:default}",
				".dsh-approval-reply__button--primary{background:var(--dsw-alias-button-primary-fill);border-color:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}"
			].join("\n");
			document.head.appendChild(style);
		}

		/**
		 * Observe only the active interaction of the wrapped conversation.
		 * @param props current session ID, host session service, and locale translator.
		 */
		function ApprovalForSession({ sessionId, t, uiSession }) {
			// Older desktop hosts publish actionable approvals in the session status.
			const direct = uiSession.pendingInteractions;
			const store = direct ?? uiSession.sessionStatus;
			const subscribe = react.useCallback((listener) => store.subscribe(listener), [store]);
			const getSnapshot = react.useCallback(() => {
				const entry = store.getSnapshot().get(sessionId);
				return direct ? entry : entry?.pendingInteraction;
			}, [store, direct, sessionId]);
			const pending = useStoreSelector(subscribe, getSnapshot);
			if (pending?.kind !== "approval" || typeof pending.answer !== "function") return null;
			return react.createElement(ApprovalReplyPanel, { key: pending.key ?? pending.callId, sessionId, pending, t });
		}

		function ApprovalReplyPanel({ sessionId, pending, t }) {
			const tr = typeof t === "function" ? t : (key) => key;
			const [text, setText] = react.useState("");
			const [busy, setBusy] = react.useState(false);
			const [error, setError] = react.useState("");

			const toolName = String(pending.toolName ?? "");
			const callId = pending.callId === undefined ? "" : String(pending.callId);

			const submit = async (sendText) => {
				if (busy) return;
				if (sendText && text.trim() === "") {
					setError(tr("panel.empty"));
					return;
				}
				setBusy(true);
				setError("");
				try {
					if (sendText) {
						const response = await fetch(ENDPOINT, {
							method: "POST",
							headers: { "content-type": "application/json" },
							credentials: "same-origin",
							body: JSON.stringify({ sessionId, callId, text: text.trim() })
						});
						const data = await response.json().catch(() => null);
						if (!response.ok || data === null || data.ok !== true) {
							throw new Error(data !== null && typeof data.message === "string"
								? data.message
								: "HTTP " + response.status);
						}
					}
					await pending.answer("rejected");
					setText("");
				} catch (failure) {
					setError(format(tr("panel.failed"), {
						message: failure instanceof Error ? failure.message : String(failure)
					}));
					setBusy(false);
				}
			};

			const onKeyDown = (event) => {
				if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) return;
				event.preventDefault();
				void submit(true);
			};

			return react.createElement(
				"section",
				{ className: "dsh-approval-reply", "data-dsh-approval-reply": true, "aria-label": tr("panel.title") },
				react.createElement("div", { className: "dsh-approval-reply__head" },
					react.createElement("span", { className: "dsh-approval-reply__title" }, tr("panel.title")),
					toolName === "" ? null : react.createElement("span", { className: "dsh-approval-reply__tool" },
						format(tr("panel.tool"), { tool: toolName }))
				),
				react.createElement("p", { className: "dsh-approval-reply__hint" }, tr("panel.hint")),
				react.createElement("textarea", {
					className: "dsh-approval-reply__input",
					value: text,
					maxLength: MAX_TEXT_CHARS,
					placeholder: tr("panel.placeholder"),
					disabled: busy,
					onChange: (event) => { setText(event.target.value); },
					onKeyDown
				}),
				react.createElement("div", { className: "dsh-approval-reply__row" },
					error === "" ? null : react.createElement("span", { className: "dsh-approval-reply__error" }, error),
					react.createElement("button", {
						type: "button",
						className: "dsh-approval-reply__button",
						disabled: busy,
						onClick: () => { void submit(false); }
					}, tr("panel.reject")),
					react.createElement("button", {
						type: "button",
						className: "dsh-approval-reply__button dsh-approval-reply__button--primary",
						disabled: busy,
						onClick: () => { void submit(true); }
					}, busy ? tr("panel.busy") : tr("panel.send"))
				)
			);
		}

		/** Frame layer: render the Conversation untouched and add the panel for its Session. */
		function ApprovalReplyLayer(props) {
			const t = props.t;
			const holder = react.useRef(null);
			const [sessionId, setSessionId] = react.useState(undefined);
			react.useEffect(() => {
				const node = holder.current;
				const scope = node === null ? null : node.closest(SESSION_ATTR);
				const next = scope === null ? undefined : scope.getAttribute("data-conversation-session") ?? undefined;
				setSessionId(next);
			});
			return react.createElement(
				"div",
				{ className: "dsh-approval-reply-layer", ref: holder },
				props.children,
				sessionId === undefined ? null : react.createElement(ApprovalForSession, { sessionId, t, uiSession: props.uiSession })
			);
		}

		const inject = ["slots", "locale", "uiSession"];

		function apply(ctx) {
			if (!ctx.uiSession.pendingInteractions && !ctx.uiSession.sessionStatus) return;
			installStyles();
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-approval-reply: dictionaries");
			ctx.slots.inject("conversation.hero.frame", () => {
				const dispose = ctx.slots.register({
					name: "conversation.hero.frame",
					id: "approval-reply",
					order: 40,
					locale: NS,
					inject: () => ({ uiSession: ctx.uiSession })
				}, ApprovalReplyLayer);
				return () => dispose();
			});
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
