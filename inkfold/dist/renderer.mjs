// \0cecilia-sdk:react
var e = globalThis.__CECILIA_SDK__;
if (!e) throw Error("Cecilia renderer SDK runtime bridge (`globalThis.__CECILIA_SDK__`) is not available.");
var { Children: t, Component: n, Fragment: r, Profiler: i, PureComponent: a, StrictMode: o, Suspense: s, act: c, cache: l, cloneElement: u, createContext: d, createElement: f, createRef: p, forwardRef: m, isValidElement: h, lazy: g, memo: _, startTransition: v, use: y, useActionState: b, useCallback: x, useContext: S, useDebugValue: C, useDeferredValue: w, useEffect: T, useId: E, useImperativeHandle: ee, useInsertionEffect: te, useLayoutEffect: ne, useMemo: D, useOptimistic: re, useReducer: ie, useRef: O, useState: k, useSyncExternalStore: ae, useTransition: oe, version: se } = e.React;
// node_modules/@acidify/cecilia-plugin-sdk/dist/renderer.js
function A() {
	let e = globalThis.__CECILIA_SDK__;
	if (!e) throw Error("Cecilia renderer SDK runtime bridge (`globalThis.__CECILIA_SDK__`) is not available.");
	return e;
}
// node_modules/@acidify/cecilia-plugin-sdk/dist/ui.js
function j(e) {
	let t = A();
	return t.h(t.ui.Button, e);
}
function M(e) {
	let t = A();
	return t.h(t.ui.Switch, e);
}
function N(e) {
	let t = A();
	return t.h(t.ui.Chip, e);
}
function P(e) {
	let t = A();
	return t.h(t.ui.Spinner, e);
}
function F(e) {
	let t = A();
	return t.h(t.ui.Stack, e);
}
function I(e) {
	let t = A();
	return t.h(t.ui.Popover, e);
}
function L(e) {
	let t = A();
	return t.h(t.ui.TextArea, e);
}
function R(e) {
	let t = A();
	return t.h(t.ui.Dialog, e);
}
Object.assign((e) => A().toast(e), { danger: (e) => A().toast.danger(e) });
// src/wire.ts
var z = 3e3, B = 4096, V = RegExp("⁠︁︀︁([\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]+)⁠?|⁣‌​‌​⁣([​‌‍⁠]+)⁣?", "gu");
function H(e) {
	return e.includes("⁠") || e.includes("⁣") ? e.replace(V, "") : e;
}
// \0cecilia-sdk:jsx-runtime
var U = globalThis.__CECILIA_SDK__;
if (!U) throw Error("Cecilia renderer SDK runtime bridge (`globalThis.__CECILIA_SDK__`) is not available.");
var { jsx: W, jsxs: G, Fragment: K } = U.jsxRuntime;
// src/renderer.tsx
async function q(e, t, n) {
	try {
		return await e.rpc.mutate(t, n);
	} catch {
		return { error: "无法连接墨笺，请检查插件是否已启用。" };
	}
}
function J({ className: e }) {
	return /* @__PURE__ */ G("svg", {
		className: e,
		width: "17",
		height: "17",
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.8",
		strokeLinecap: "round",
		"aria-hidden": "true",
		children: [/* @__PURE__ */ W("rect", {
			x: "4.5",
			y: "10",
			width: "15",
			height: "11",
			rx: "3"
		}), /* @__PURE__ */ W("path", { d: "M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2" })]
	});
}
function Y({ ctx: e, composer: t, signal: n, self: r, close: i }) {
	let a = e.config.useConfig().alphabet === "compat" ? "compat" : "compact", [o, s] = k(""), [c, l] = k(""), [u, d] = k(), [f, p] = k(!1), [m, h] = k(), [g, _] = k(""), [v, y] = k(!1), b = O(!1), x = O(!1), S = t.peer;
	T(() => {
		b.current = !0;
		let t = !1;
		return q(e, "status").then((e) => {
			t || ("error" in e ? _(e.error) : (d(e.data), p(e.data)));
		}), () => {
			t = !0, b.current = !1;
		};
	}, [e]), T(() => {
		if (h(void 0), !o.trim() || !c.trim()) return;
		let t = !1, r = window.setTimeout(async () => {
			let n = await q(e, "measure", {
				cover: o,
				note: c,
				alphabet: a
			});
			t || h(n);
		}, 150), i = () => {
			t = !0, window.clearTimeout(r);
		};
		return n.addEventListener("abort", i, { once: !0 }), () => {
			i(), n.removeEventListener("abort", i);
		};
	}, [
		e,
		o,
		c,
		a,
		n
	]);
	let C = u !== void 0 && m && "data" in m && m.data.fits, w = g || m && ("error" in m ? m.error : m.data.fits ? "" : "消息过长，请缩短后再发。");
	async function E() {
		if (!(!C || x.current || t.disabled || n.aborted)) {
			x.current = !0, y(!0), _("");
			try {
				let s = await q(e, "seal", {
					cover: o,
					note: c,
					alphabet: a,
					locked: f,
					self: r,
					peer: S
				});
				if (!b.current || n.aborted) return;
				if ("error" in s) return _(s.error);
				let l = e.workspace.getActiveChat();
				if (!l?.online || l.peer.scene !== S.scene || l.peer.uin !== S.uin || e.account.getSelf()?.uin !== r) return _("会话或账号已变化，已停止发送。");
				await e.chat.send(S, [{
					type: "text",
					text: s.data
				}], { source: "extension" }), b.current && !n.aborted && (t.notifySent(), i(), t.focus());
			} catch {
				b.current && _("未能提交，请检查网络和当前会话。");
			} finally {
				x.current = !1, b.current && y(!1);
			}
		}
	}
	return /* @__PURE__ */ W("div", {
		className: "inkfold-write",
		children: /* @__PURE__ */ G(F, {
			gap: "md",
			children: [
				/* @__PURE__ */ G(F, {
					direction: "horizontal",
					align: "center",
					justify: "between",
					children: [/* @__PURE__ */ W("strong", { children: "写墨笺" }), /* @__PURE__ */ W(N, {
						size: "sm",
						variant: "soft",
						children: a === "compact" ? "紧凑" : "兼容"
					})]
				}),
				/* @__PURE__ */ W(L, {
					rows: 2,
					label: "公开文字",
					placeholder: "所有人都能看到",
					value: o,
					isDisabled: v,
					onChange: (e) => s(e.slice(0, z + 1))
				}),
				/* @__PURE__ */ W(L, {
					rows: 3,
					label: "隐藏内容",
					placeholder: "打开墨笺后才能看到",
					value: c,
					isDisabled: v,
					className: "inkfold-secret",
					onChange: (e) => l(e.slice(0, B + 1))
				}),
				/* @__PURE__ */ G("div", {
					className: "inkfold-security",
					children: [u && /* @__PURE__ */ W(M, {
						size: "sm",
						isSelected: f,
						onChange: p,
						isDisabled: v,
						children: "使用共享口令"
					}), /* @__PURE__ */ W("div", {
						className: "inkfold-help",
						children: u === void 0 ? g ? "" : "正在读取口令状态…" : f ? "接收方需设置相同口令，并在原会话中打开。" : "仅绑定会话和发信人。知道相关号码的人可解读，请勿用于保密。"
					})]
				}),
				w && /* @__PURE__ */ W("div", {
					role: "alert",
					className: "inkfold-error",
					children: w
				}),
				/* @__PURE__ */ G(F, {
					direction: "horizontal",
					align: "center",
					justify: "between",
					gap: "sm",
					children: [/* @__PURE__ */ W("span", {
						className: "inkfold-help",
						"aria-live": "polite",
						children: m && "data" in m ? /* @__PURE__ */ G(K, { children: [
							"共 ",
							m.data.symbols,
							" 个字符",
							/* @__PURE__ */ W("br", {}),
							"≤ ",
							m.data.bytes,
							" / ",
							z,
							" 字节"
						] }) : "关闭后清空草稿"
					}), /* @__PURE__ */ G(F, {
						direction: "horizontal",
						gap: "xs",
						children: [/* @__PURE__ */ W(j, {
							size: "sm",
							variant: "ghost",
							onPress: i,
							isDisabled: v,
							children: "取消"
						}), /* @__PURE__ */ W(j, {
							size: "sm",
							variant: "primary",
							isDisabled: !C || v || t.disabled,
							isPending: v,
							onPress: () => void E(),
							children: "加密发送"
						})]
					})]
				})
			]
		})
	});
}
function X({ ctx: e, composer: t, signal: n }) {
	let { self: r, online: i } = e.account.useAccount(), [a, o] = k(!1);
	return t.peer.scene === "dataline" ? null : /* @__PURE__ */ W(I, {
		isOpen: a,
		onOpenChange: o,
		placement: t.placement,
		offset: 10,
		"aria-label": "写墨笺",
		trigger: /* @__PURE__ */ W(j, {
			size: "sm",
			variant: "ghost",
			isIconOnly: !0,
			isDisabled: t.disabled || !r || !i,
			"aria-label": "写墨笺",
			className: a ? "inkfold-tool inkfold-active" : "inkfold-tool",
			children: /* @__PURE__ */ W(J, {})
		}),
		children: a && r && /* @__PURE__ */ W(Y, {
			ctx: e,
			composer: t,
			signal: n,
			self: r.uin,
			close: () => o(!1)
		}, r.uin)
	});
}
function Z({ ctx: e, message: t, text: n, account: r }) {
	let [i, a] = k(!1), [o, s] = k(), { scene: c, uin: l } = t.peer, u = t.sender.uin;
	T(() => {
		if (!i || !r) return;
		let t = !1;
		return q(e, "open", {
			self: r,
			peer: {
				scene: c,
				uin: l
			},
			sender: u,
			text: n
		}).then((e) => {
			t || s(e);
		}), () => {
			t = !0;
		};
	}, [
		e,
		i,
		r,
		c,
		l,
		u,
		n
	]);
	function d() {
		a(!1), s(void 0);
	}
	return /* @__PURE__ */ G(K, { children: [/* @__PURE__ */ W(j, {
		size: "sm",
		isIconOnly: !0,
		variant: "ghost",
		"aria-label": "打开墨笺",
		className: "inkfold-read",
		onPress: () => a(!0),
		children: /* @__PURE__ */ W(J, {})
	}), i && /* @__PURE__ */ W(R, {
		isOpen: !0,
		onClose: d,
		title: "墨笺",
		className: "inkfold-dialog",
		footer: /* @__PURE__ */ W(j, {
			size: "sm",
			variant: "secondary",
			onPress: d,
			children: "收起"
		}),
		children: r ? o ? "error" in o ? /* @__PURE__ */ W("div", {
			role: "alert",
			className: "inkfold-error",
			children: o.error
		}) : /* @__PURE__ */ G(F, {
			gap: "sm",
			children: [/* @__PURE__ */ W("div", {
				className: "inkfold-note",
				dir: "auto",
				children: o.data.note
			}), /* @__PURE__ */ W("div", {
				className: "inkfold-help",
				children: o.data.locked ? "共享口令 · 已通过验证" : "仅绑定会话和发信人 · 未使用共享口令"
			})]
		}) : /* @__PURE__ */ W(P, { size: "sm" }) : /* @__PURE__ */ W("span", { children: "请先登录。" })
	})] });
}
function Q({ ctx: e, message: t, text: n }) {
	let r = e.account.useAccount().self?.uin;
	return /* @__PURE__ */ W(Z, {
		account: r,
		ctx: e,
		message: t,
		text: n
	}, r);
}
var $ = { activate(e) {
	let t = new AbortController();
	e.subscriptions.add(() => t.abort());
	let n = /* @__PURE__ */ new WeakMap(), r = /* @__PURE__ */ new WeakMap();
	e.composer.registerToolbarButton({
		id: "inkfold.write",
		label: "写墨笺",
		defaultSide: "left",
		renderIcon: (e) => /* @__PURE__ */ W(J, { className: e }),
		render: (n) => /* @__PURE__ */ W(X, {
			ctx: e,
			composer: n,
			signal: t.signal
		}, n.peer.scene + n.peer.uin)
	}), e.messages.registerRowRenderer({
		id: "inkfold.cover",
		match(e) {
			if (e.status === "recalled") return !1;
			if (n.has(e)) return !0;
			let t = (
			// src/bubble.ts
			function(e) {
				if (e.status === "recalled" || !e.segments.some((e) => e.type === "text" && /[\u2060\u2063]/u.test(e.text))) return;
				let t = [], n = !1, r;
				for (let i = 0; i < e.segments.length; i++) {
					let a = e.segments[i];
					if (a.type !== "text") {
						t.push(a);
						continue;
					}
					let o = a.text;
					for (; i + 1 < e.segments.length;) {
						let t = e.segments[i + 1];
						if (t.type !== "text") break;
						o += t.text, i++;
					}
					let s = H(o);
					s !== o && (n = !0, !t.length && i === e.segments.length - 1 && (r = o)), t.push({
						type: "text",
						text: s
					});
				}
				if (n) return {
					display: {
						...e,
						segments: t
					},
					text: r
				};
			})(e);
			return t ? (n.set(e, t), t.text && r.set(t.display, t.text), !0) : !1;
		},
		render({ message: e, renderBubble: t, renderDefault: r }) {
			let i = n.get(e);
			return i ? t({
				message: i.display,
				actions: { onPlusOne: !1 }
			}) : r();
		}
	}), e.slots.register("message.beside", {
		id: "inkfold.read",
		when: ({ message: e, selecting: t, recalling: n }) => !t && !n && e.status === "sent" && r.has(e),
		render: ({ message: t }) => {
			let n = r.get(t);
			return n && /* @__PURE__ */ W(Q, {
				ctx: e,
				message: t,
				text: n
			}, t.id);
		}
	}), e.messages.registerInlineRule({
		id: "inkfold.clean-quotes",
		transformText: H
	}), e.messages.onBeforeSend((e) => {
		if (e.source !== "composer") return { action: "continue" };
		let t = !1, n = e.content.map((e) => {
			if (e.type !== "text") return e;
			let n = H(e.text);
			return n === e.text ? e : (t = !0, {
				...e,
				text: n
			});
		});
		return t ? {
			action: "continue",
			content: n
		} : { action: "continue" };
	});
} };
export { $ as default };
