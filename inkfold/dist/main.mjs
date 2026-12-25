import { createCipheriv, createDecipheriv, createHash, pbkdf2, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
// node_modules/@acidify/cecilia-plugin-sdk/dist/main.js
/** Identity helper providing type checking and autocompletion for an external plugin's main-process entry module. */
function defineMainPlugin(plugin) {
	return plugin;
}
// src/wire.ts
const MAX_BYTES = 3e3;
const MAX_NOTE = 4096;
const start = {
	compact: "⁠︁︀︁",
	compat: "⁣‌​‌​⁣"
};
const end = {
	compact: "⁠",
	compat: "⁣"
};
const digits = "​‌‍⁠";
const frames = new RegExp(start.compact + "([\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]+)" + end.compact + "?|" + start.compat + "([​‌‍⁠]+)" + end.compat + "?", "gu");
function clean(text) {
	return text.includes("⁠") || text.includes("⁣") ? text.replace(frames, "") : text;
}
function estimate(cover, size, mode) {
	const base = cover + start[mode] + end[mode];
	const count = size + 29;
	const symbols = Array.from(base).length + count * (mode === "compact" ? 1 : 4);
	const bytes = new TextEncoder().encode(base).length + count * (mode === "compact" ? 4 : 12);
	return {
		symbols,
		bytes,
		fits: bytes <= MAX_BYTES
	};
}
function encodeFrame(frame, mode) {
	let text = start[mode];
	for (const byte of frame) if (mode === "compact") text += String.fromCodePoint(byte < 16 ? 65024 + byte : 917760 + byte - 16);
	else for (const shift of [
		6,
		4,
		2,
		0
	]) text += digits[byte >> shift & 3];
	return text + end[mode];
}
function parseFrame(text) {
	if (typeof text !== "string" || text.length > 3e3 || new TextEncoder().encode(text).length > 3e3) return;
	const match = text.matchAll(frames).next().value;
	if (!match || match.index + match[0].length !== text.length) return;
	const cover = text.slice(0, match.index);
	if (!visible(cover) || clean(cover) !== cover) return;
	const mode = match[1] ? "compact" : "compat";
	if (!match[0].endsWith(end[mode])) return;
	const bytes = [];
	if (mode === "compact") for (const symbol of match[1]) {
		const n = symbol.codePointAt(0);
		bytes.push(n < 65536 ? n - 65024 : n - 917760 + 16);
	}
	else {
		const data = match[2];
		if (data.length % 4 !== 0) return;
		for (let i = 0; i < data.length; i += 4) {
			let byte = 0;
			for (let j = 0; j < 4; j++) byte = byte * 4 + digits.indexOf(data[i + j]);
			bytes.push(byte);
		}
	}
	const flags = bytes[0];
	if (bytes.length <= 29 || (flags & 240) !== 16 || Boolean(flags & 8) !== (mode === "compat")) return;
	return {
		cover,
		flags,
		locked: Boolean(flags & 4),
		frame: Uint8Array.from(bytes)
	};
}
function visible(text) {
	return text.isWellFormed() && /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text);
}
// src/codec.ts
const derive = promisify(pbkdf2);
const UTF16 = 1;
const BROTLI = 2;
var NoteError = class extends Error {};
function checkId(value) {
	if (!Number.isSafeInteger(value) || value <= 0) throw new NoteError("无法确认 QQ 号或会话。");
}
function binding(peer, self, sender) {
	checkId(self);
	checkId(sender);
	checkId(peer.uin);
	if (peer.scene === "group") return "inkfold/v1/group/" + peer.uin + "/" + sender;
	if (peer.scene !== "friend" || sender !== self && sender !== peer.uin) throw new NoteError("无法匹配私聊双方。");
	return "inkfold/v1/friend/" + sender + "/" + (sender === self ? peer.uin : self);
}
function prepare({ cover, note, alphabet }) {
	if (alphabet !== "compact" && alphabet !== "compat") throw new NoteError("未知的隐写方式。");
	if (typeof cover !== "string" || cover.length > 3e3 || !visible(cover) || clean(cover) !== cover) throw new NoteError("请填写可见的普通明文，不能嵌套墨笺。");
	if (typeof note !== "string" || !note.trim() || !note.isWellFormed()) throw new NoteError("请填写密文内容。");
	if (Buffer.byteLength(note) > 4096) throw new NoteError("密文原文最多 4096 字节，请分开发送。");
	const utf8 = Buffer.from(note);
	const wide = Buffer.from(note, "utf16le");
	let payload = utf8;
	let format = 0;
	if (wide.length < payload.length) {
		payload = wide;
		format = UTF16;
	}
	if (payload.length >= 16) for (const [i, bytes] of [utf8, wide].entries()) {
		if (bytes.length > 4096) continue;
		const compressed = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
		if (compressed.length < payload.length) {
			payload = compressed;
			format = BROTLI | i;
		}
	}
	return {
		format,
		payload,
		size: estimate(cover, payload.length, alphabet)
	};
}
function measure(draft) {
	return prepare(draft).size;
}
async function keyFor(scope, nonce, password) {
	const salt = Buffer.concat([Buffer.from(scope + "\0"), nonce]);
	if (password) return derive(password, salt, 6e5, 32, "sha256");
	return createHash("sha256").update(salt).digest();
}
function additionalData(scope, flags, cover) {
	return Buffer.from(JSON.stringify([
		scope,
		flags,
		cover.replace(/\r\n?/g, "\n")
	]));
}
async function seal(input, password) {
	const scope = binding(input.peer, input.self, input.self);
	const { format, payload, size } = prepare(input);
	if (!size.fits) throw new NoteError("消息过长，请缩短文字或改用紧凑模式。");
	if (typeof input.locked !== "boolean" || input.locked && !password) throw new NoteError("共享口令不可用，请检查设置后重新打开。");
	const flags = 16 | format | (input.locked ? 4 : 0) | (input.alphabet === "compat" ? 8 : 0);
	const nonce = randomBytes(12);
	const key = await keyFor(scope, nonce, input.locked ? password : void 0);
	try {
		const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
		cipher.setAAD(additionalData(scope, flags, input.cover));
		const frame = Buffer.concat([
			Buffer.from([flags]),
			nonce,
			cipher.update(payload),
			cipher.final(),
			cipher.getAuthTag()
		]);
		return input.cover + encodeFrame(frame, input.alphabet);
	} finally {
		key.fill(0);
	}
}
async function openNote(input, password) {
	const scope = binding(input.peer, input.self, input.sender);
	const parsed = parseFrame(input.text);
	if (!parsed) throw new NoteError("墨笺不完整，可能有字符被过滤。");
	const { frame, flags, locked, cover } = parsed;
	if (locked && !password) throw new NoteError("这张墨笺需要共享口令，请在插件设置中填写。");
	const nonce = Buffer.from(frame.subarray(1, 13));
	const key = await keyFor(scope, nonce, locked ? password : void 0);
	try {
		const cipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
		cipher.setAAD(additionalData(scope, flags, cover));
		cipher.setAuthTag(frame.subarray(-16));
		const body = Buffer.concat([cipher.update(frame.subarray(13, -16)), cipher.final()]);
		const raw = flags & BROTLI ? brotliDecompressSync(body, { maxOutputLength: MAX_NOTE }) : body;
		const note = new TextDecoder(flags & UTF16 ? "utf-16le" : "utf-8", {
			fatal: true,
			ignoreBOM: true
		}).decode(raw);
		if (!note.trim() || Buffer.byteLength(note) > 4096) throw new Error();
		return {
			note,
			locked
		};
	} catch {
		throw new NoteError(locked ? "验证失败，请检查共享口令和原始会话，或确认消息是否完整。" : "验证失败，发信人、会话或消息内容已改变。");
	} finally {
		key.fill(0);
	}
}
// src/main.ts
async function guarded(job) {
	try {
		return { data: await job() };
	} catch (error) {
		return { error: error instanceof NoteError ? error.message : "本机处理失败，请检查账号和插件设置。" };
	}
}
var main_default = defineMainPlugin({ activate(ctx) {
	const password = async () => (await ctx.secrets.get("passphrase"))?.trim();
	const checkAccount = (self) => {
		if (ctx.account.getStatus().uin !== self) throw new NoteError("当前账号已变化，请重新打开墨笺。");
	};
	ctx.rpc.handle("status", () => guarded(async () => Boolean(await password())));
	ctx.rpc.handle("measure", (draft) => guarded(() => measure(draft)));
	ctx.rpc.handle("seal", (input) => guarded(async () => {
		checkAccount(input.self);
		const text = await seal(input, input.locked ? await password() : void 0);
		checkAccount(input.self);
		return text;
	}));
	ctx.rpc.handle("open", (input) => guarded(async () => {
		checkAccount(input.self);
		const result = await openNote(input, await password());
		checkAccount(input.self);
		return result;
	}));
} });
export { main_default as default };
