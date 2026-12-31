import { createCipheriv, createDecipheriv, createHash, pbkdf2, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import type { Peer } from '@acidify/cecilia-plugin-sdk/model'
import {
  clean, COMPAT, CONTEXT_BYTES, encodeFrame, estimate, HIDE_LOCK, IV, LOCKED, MAX_NOTE, MAX_BYTES, parseFrame, PORTABLE,
  TAG, VERSION, visible, type Draft, type OpenRequest, type SealRequest,
} from './wire.ts'

const derive = promisify(pbkdf2)
const UTF16 = 1
const BROTLI = 2

export class NoteError extends Error {}

function checkId(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new NoteError('无法确认 QQ 号或会话。')
}

export function binding(peer: Peer, self: number, sender: number) {
  checkId(self)
  checkId(sender)
  checkId(peer.uin)
  if (peer.scene === 'group') return 'inkfold/v1/group/' + peer.uin + '/' + sender
  if (peer.scene !== 'friend' || (sender !== self && sender !== peer.uin)) {
    throw new NoteError('无法匹配私聊双方。')
  }
  // The two clients have opposite "peer" values. Use sender, recipient in that order.
  return 'inkfold/v1/friend/' + sender + '/' + (sender === self ? peer.uin : self)
}

function prepare({ cover, note, alphabet, locked }: Draft) {
  if (alphabet !== 'compact' && alphabet !== 'compat') throw new NoteError('未知的隐写方式。')
  if (typeof cover !== 'string' || cover.length > MAX_BYTES || !visible(cover) || clean(cover) !== cover) {
    throw new NoteError('请填写公开文字，不能嵌套墨笺。')
  }
  if (typeof note !== 'string' || !note.trim() || !note.isWellFormed()) throw new NoteError('请填写隐藏内容。')
  if (Buffer.byteLength(note) > MAX_NOTE) throw new NoteError('隐藏内容最多 4096 字节，请分开发送。')
  const utf8 = Buffer.from(note)
  const wide = Buffer.from(note, 'utf16le')
  let payload = utf8
  let format = 0
  if (wide.length < payload.length) {
    payload = wide
    format = UTF16
  }
  // Only compress the note, before encryption. Never mix the cover or key into compression.
  if (payload.length >= 16) {
    for (const [i, bytes] of [utf8, wide].entries()) {
      // The decoder applies its output limit to the encoded bytes, before UTF-16 conversion.
      if (bytes.length > MAX_NOTE) continue
      const compressed = brotliCompressSync(bytes, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
      })
      if (compressed.length < payload.length) {
        payload = compressed
        format = BROTLI | i
      }
    }
  }
  return { format, payload, size: estimate(cover, payload.length + (locked ? CONTEXT_BYTES : 0), alphabet) }
}

export function measure(draft: Draft) {
  return prepare(draft).size
}

export async function keyFor(scope: string, nonce: Buffer, password?: string) {
  const salt = Buffer.concat([Buffer.from(scope + '\0'), nonce])
  if (password) return derive(password, salt, 600_000, 32, 'sha256')
  // Public-context mode is intentionally readable by anyone who knows the IDs.
  return createHash('sha256').update(salt).digest()
}

function additionalData(scope: string, flags: number, cover: string) {
  return Buffer.from(JSON.stringify([scope, flags, cover.replace(/\r\n?/g, '\n')]))
}

// Forwarded records lack the original peer and sender. Keep their binding inside
// the authenticated ciphertext so ordinary messages still check both IDs.
const portableScope = 'inkfold/v2/passphrase'
function contextId(scope: string) {
  return createHash('sha256').update(scope).digest().subarray(0, CONTEXT_BYTES)
}

export async function seal(input: SealRequest, password?: string): Promise<string> {
  const original = binding(input.peer, input.self, input.self)
  const scope = input.locked ? portableScope : original
  const { format, payload, size } = prepare(input)
  if (!size.fits) throw new NoteError('消息过长，请缩短文字或改用紧凑模式。')
  if (typeof input.locked !== 'boolean' || (input.locked && !password)) {
    throw new NoteError('共享口令不可用，请检查设置后重新打开。')
  }
  const version = input.locked ? PORTABLE | LOCKED | (input.hideLock ? HIDE_LOCK : 0) : VERSION
  const flags = version | format | (input.alphabet === 'compat' ? COMPAT : 0)
  const nonce = randomBytes(IV)
  const key = await keyFor(scope, nonce, input.locked ? password : undefined)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
    cipher.setAAD(additionalData(scope, flags, input.cover))
    const frame = Buffer.concat([
      Buffer.from([flags]), nonce, input.locked ? cipher.update(contextId(original)) : Buffer.alloc(0),
      cipher.update(payload), cipher.final(), cipher.getAuthTag(),
    ])
    return input.cover + encodeFrame(frame, input.alphabet)
  } finally {
    key.fill(0)
  }
}

async function authenticate(input: OpenRequest, password?: string) {
  const parsed = parseFrame(input.text)
  if (!parsed) throw new NoteError('墨笺不完整，可能有字符被过滤。')
  const { frame, flags, locked, cover, portable } = parsed
  const original = input.forwarded ? undefined : binding(input.peer, input.self, input.sender)
  const scope = portable ? portableScope : original
  if (!scope) throw new NoteError('此消息包含加密内容，请在原会话中查看。')
  if (locked && !password) throw new NoteError('这张墨笺需要共享口令，请在插件设置中填写。')
  const nonce = Buffer.from(frame.subarray(1, 1 + IV))
  const key = await keyFor(scope, nonce, locked ? password : undefined)
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
    cipher.setAAD(additionalData(scope, flags, cover))
    cipher.setAuthTag(frame.subarray(-TAG))
    const body = Buffer.concat([cipher.update(frame.subarray(1 + IV, -TAG)), cipher.final()])
    if (portable && original && !body.subarray(0, CONTEXT_BYTES).equals(contextId(original))) {
      body.fill(0)
      throw new Error()
    }
    return { body, flags, locked, portable }
  } catch {
    throw new NoteError(locked
      ? '验证失败，请核对共享口令、会话和消息内容。'
      : '验证失败，发信人、会话或消息内容已改变。')
  } finally {
    key.fill(0)
  }
}

export async function canRead(input: OpenRequest, password?: string) {
  if (!password) return false
  try {
    const { body, locked } = await authenticate(input, password)
    body.fill(0)
    return locked
  } catch {
    return false
  }
}

export async function openNote(input: OpenRequest, password?: string) {
  const { body, flags, locked, portable } = await authenticate(input, password)
  try {
    const payload = portable ? body.subarray(CONTEXT_BYTES) : body
    const raw = flags & BROTLI ? brotliDecompressSync(payload, { maxOutputLength: MAX_NOTE }) : payload
    const note = new TextDecoder(flags & UTF16 ? 'utf-16le' : 'utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
    if (!note.trim() || Buffer.byteLength(note) > MAX_NOTE) throw new Error()
    return { note, locked }
  } catch {
    throw new NoteError('墨笺内容损坏，无法读取。')
  } finally {
    body.fill(0)
  }
}
