// DSH owns approval handling. The dock can be hidden while a native card
// covers the composer. Offer a normal SessionFace.prompt only after it closes.
// Never interpret an outcome, answer an approval, or auto-submit the draft.
window.__ModuleLoader__.load({
	id: "dsh-approval-reply",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const react = require("react");

		const NS = "approvalReply";
		const MAX_TEXT_CHARS = 8000;

		const zh = {
			"panel.title": "补充说明",
			"panel.hint": "审批卡已关闭。你可以把补充说明作为下一条消息发送，或直接关闭。",
			"panel.placeholder": "例如：不要写远端那个目录，先只处理本地副本。",
			"panel.send": "发送后续说明",
			"panel.sending": "发送中…",
			"panel.empty": "先写一点说明。",
			"panel.dismiss": "关闭",
			"panel.failed": "说明未发出：{message}"
		};
		const en = {
			"panel.title": "Follow-up instruction",
			"panel.hint": "The approval card has closed. Send an optional message to this session or dismiss the form.",
			"panel.placeholder": "For example: do not write that remote directory, work on the local copy first.",
			"panel.send": "Send follow-up",
			"panel.sending": "Sending…",
			"panel.empty": "Write an instruction first.",
			"panel.dismiss": "Dismiss",
			"panel.failed": "The follow-up was not sent: {message}"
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

		function pendingApproval(source, sessionId) {
			const row = source?.getSnapshot?.()?.get(sessionId);
			const interaction = row?.pendingInteraction ?? row;
			return interaction?.kind === "approval" ? interaction : null;
		}

		/** Frame the human follow-up as non-approval context; the SDK persists this text verbatim. */
		function frameSteering(toolName, text) {
			const rawTool = String(toolName ?? "");
			let tool = "";
			for (const ch of rawTool) { const code = ch.charCodeAt(0); tool += (code < 32 || code === 127) ? " " : ch; }
			tool = tool.replace(/\s+/g, " ").trim().slice(0, 160);
			const subject = tool === "" ? "the work in this session" : 'the tool "' + tool + '"';
			return "Follow-up instruction from the user about " + subject + ":" + String.fromCharCode(10) + String.fromCharCode(10) + text;
		}

		/** Submit exactly one text prompt through the official Client Session SDK. */
		async function sendFollowUp(sessions, sessionId, text) {
			if (!sessions || typeof sessions.using !== "function") throw new Error("session send API is unavailable");
			return sessions.using(sessionId, { source: "approval-reply", connection: false }, async (reference) => {
				const session = reference?.binding?.session;
				if (!session || typeof session.prompt !== "function") throw new Error("session face is unavailable");
				const result = await session.prompt([{ type: "text", text }], "queue");
				if (result?.ok !== true) throw new Error(result?.error?.message || "the Host did not accept the follow-up");
				return result.value;
			});
		}

		function installStyles() {
			if (typeof document === "undefined" || document.getElementById("dsh-approval-reply-style") !== null) return;
			const style = document.createElement("style");
			style.id = "dsh-approval-reply-style";
			style.textContent = [
				".dsh-approval-reply{display:flex;flex-direction:column;gap:6px;box-sizing:border-box;width:min(100%,720px);margin:6px auto;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
				".dsh-approval-reply__title{font-size:12px;font-weight:600}",
				".dsh-approval-reply__hint{font-size:11px;line-height:1.45;margin:0;color:var(--dsw-alias-label-secondary)}",
				".dsh-approval-reply__input{width:100%;min-height:40px;resize:vertical;padding:6px 8px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.45;box-sizing:border-box}",
				".dsh-approval-reply__row{display:flex;justify-content:flex-end;align-items:center;gap:8px}",
				".dsh-approval-reply__message{font-size:11px;margin-right:auto;color:var(--dsw-alias-label-secondary)}",
				".dsh-approval-reply__message--error{color:var(--dsw-alias-state-error-primary)}",
				".dsh-approval-reply__button{appearance:none;border:.5px solid var(--dsw-alias-border-l2);border-radius:6px;padding:4px 10px;font:inherit;font-size:12px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);cursor:pointer}",
				".dsh-approval-reply__button:disabled{opacity:.5;cursor:default}"
			].join("\n");
			document.head.appendChild(style);
		}

		function ApprovalReplyPanel({ sessionId, toolName, sessions, t, dismiss }) {
			const tr = typeof t === "function" ? t : (key) => key;
			const [text, setText] = react.useState("");
			const [failed, setFailed] = react.useState("");
			const [busy, setBusy] = react.useState(false);
			const submitted = react.useRef(false);

			const send = async () => {
				if (submitted.current) return;
				const trimmed = text.trim();
				if (!trimmed) { setFailed(tr("panel.empty")); return; }
				submitted.current = true;
				setBusy(true);
				setFailed("");
				try {
					await sendFollowUp(sessions, sessionId, frameSteering(toolName, trimmed));
					dismiss();
				} catch (failure) {
					submitted.current = false;
					setBusy(false);
					setFailed(format(tr("panel.failed"), { message: failure instanceof Error ? failure.message : String(failure) }));
				}
			};

			return react.createElement(
				"section",
				{ className: "dsh-approval-reply", "data-dsh-approval-reply": true, "aria-label": tr("panel.title") },
				react.createElement("div", { className: "dsh-approval-reply__title" }, tr("panel.title")),
				react.createElement("p", { className: "dsh-approval-reply__hint" }, tr("panel.hint")),
				react.createElement("textarea", {
					className: "dsh-approval-reply__input",
					value: text,
					maxLength: MAX_TEXT_CHARS,
					placeholder: tr("panel.placeholder"),
					disabled: busy,
					onChange: (event) => { setText(event.target.value); setFailed(""); }
				}),
				react.createElement("div", { className: "dsh-approval-reply__row" },
					react.createElement("span", {
						className: "dsh-approval-reply__message" + (failed !== "" ? " dsh-approval-reply__message--error" : ""),
						role: failed !== "" ? "alert" : "status"
					}, failed),
					react.createElement("button", {
						type: "button", className: "dsh-approval-reply__button",
						disabled: busy, onClick: dismiss
					}, tr("panel.dismiss")),
					react.createElement("button", {
						type: "button",
						className: "dsh-approval-reply__button",
						disabled: busy,
						onClick: () => { void send(); }
					}, busy ? tr("panel.sending") : tr("panel.send"))
				)
			);
		}

		function ApprovalReplyDock({ sessionId, uiSession, sessions, t }) {
			const source = uiSession.pendingInteractions ?? uiSession.sessionStatus;
			const subscribe = react.useCallback((listener) => source?.subscribe?.(listener) ?? (() => {}), [source]);
			const pending = useStoreSelector(subscribe, () => pendingApproval(source, sessionId));
			const [offer, setOffer] = react.useState(null);
			// Keep only the label and local identity. A pending object contains
			// a live approval callback that must never outlive its native card.
			const key = pending?.key;
			const toolName = pending?.toolName;
			const active = pending !== null;
			react.useEffect(() => {
				if (active) setOffer({ sessionId, key, toolName });
				else setOffer(current => current?.sessionId === sessionId ? current : null);
			}, [active, sessionId, key, toolName]);
			if (active || !offer || offer.sessionId !== sessionId) return null;
			return react.createElement(ApprovalReplyPanel, {
				key: sessionId + "@" + offer.key,
				sessionId, toolName: offer.toolName, sessions, t,
				// An older request finishing must not dismiss a newer form.
				dismiss: () => setOffer(current => current === offer ? null : current)
			});
		}

		const inject = ["slots", "locale", "uiSession", "sessions"];

		function apply(ctx) {
			installStyles();
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-approval-reply: dictionaries");
			ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
				name: "conversation.input.dock",
				id: "approval-reply",
				order: 40,
				locale: NS,
				inject: () => ({ uiSession: ctx.uiSession, sessions: ctx.sessions })
			}, ApprovalReplyDock));
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
