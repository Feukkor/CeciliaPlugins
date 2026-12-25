import { createCipheriv, createDecipheriv, createHash, pbkdf2, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import type { Peer } from '@acidify/cecilia-plugin-sdk/model'
import {
  clean, COMPAT, encodeFrame, estimate, IV, LOCKED, MAX_NOTE, MAX_BYTES, parseFrame,
  TAG, VERSION, visible, type Draft, type OpenRequest, type SealRequest,
} from './wire.ts'

const derive = promisify(pbkdf2)
const UTF16 = 1
const BROTLI = 2

export class NoteError extends Error {}

function checkId(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new NoteError('无法确认 QQ 号或会话。')
}

function binding(peer: Peer, self: number, sender: number) {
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

function prepare({ cover, note, alphabet }: Draft) {
  if (alphabet !== 'compact' && alphabet !== 'compat') throw new NoteError('未知的隐写方式。')
  if (typeof cover !== 'string' || cover.length > MAX_BYTES || !visible(cover) || clean(cover) !== cover) {
    throw new NoteError('请填写可见的普通明文，不能嵌套墨笺。')
  }
  if (typeof note !== 'string' || !note.trim() || !note.isWellFormed()) throw new NoteError('请填写密文内容。')
  if (Buffer.byteLength(note) > MAX_NOTE) throw new NoteError('密文原文最多 4096 字节，请分开发送。')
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
  return { format, payload, size: estimate(cover, payload.length, alphabet) }
}

export function measure(draft: Draft) {
  return prepare(draft).size
}

async function keyFor(scope: string, nonce: Buffer, password?: string) {
  const salt = Buffer.concat([Buffer.from(scope + '\0'), nonce])
  if (password) return derive(password, salt, 600_000, 32, 'sha256')
  // Public-context mode is intentionally readable by anyone who knows the IDs.
  return createHash('sha256').update(salt).digest()
}

function additionalData(scope: string, flags: number, cover: string) {
  return Buffer.from(JSON.stringify([scope, flags, cover.replace(/\r\n?/g, '\n')]))
}

export async function seal(input: SealRequest, password?: string): Promise<string> {
  const scope = binding(input.peer, input.self, input.self)
  const { format, payload, size } = prepare(input)
  if (!size.fits) throw new NoteError('消息过长，请缩短文字或改用紧凑模式。')
  if (typeof input.locked !== 'boolean' || (input.locked && !password)) {
    throw new NoteError('共享口令不可用，请检查设置后重新打开。')
  }
  const flags = VERSION | format | (input.locked ? LOCKED : 0) | (input.alphabet === 'compat' ? COMPAT : 0)
  const nonce = randomBytes(IV)
  const key = await keyFor(scope, nonce, input.locked ? password : undefined)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
    cipher.setAAD(additionalData(scope, flags, input.cover))
    const frame = Buffer.concat([
      Buffer.from([flags]), nonce, cipher.update(payload), cipher.final(), cipher.getAuthTag(),
    ])
    return input.cover + encodeFrame(frame, input.alphabet)
  } finally {
    key.fill(0)
  }
}

export async function openNote(input: OpenRequest, password?: string) {
  const scope = binding(input.peer, input.self, input.sender)
  const parsed = parseFrame(input.text)
  if (!parsed) throw new NoteError('墨笺不完整，可能有字符被过滤。')
  const { frame, flags, locked, cover } = parsed
  if (locked && !password) throw new NoteError('这张墨笺需要共享口令，请在插件设置中填写。')
  const nonce = Buffer.from(frame.subarray(1, 1 + IV))
  const key = await keyFor(scope, nonce, locked ? password : undefined)
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
    cipher.setAAD(additionalData(scope, flags, cover))
    cipher.setAuthTag(frame.subarray(-TAG))
    const body = Buffer.concat([cipher.update(frame.subarray(1 + IV, -TAG)), cipher.final()])
    // Authenticate first. Bound decompression even for authenticated, untrusted senders.
    const raw = flags & BROTLI ? brotliDecompressSync(body, { maxOutputLength: MAX_NOTE }) : body
    const note = new TextDecoder(flags & UTF16 ? 'utf-16le' : 'utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
    if (!note.trim() || Buffer.byteLength(note) > MAX_NOTE) throw new Error()
    return { note, locked }
  } catch {
    throw new NoteError(locked
      ? '验证失败，请检查共享口令和原始会话，或确认消息是否完整。'
      : '验证失败，发信人、会话或消息内容已改变。')
  } finally {
    key.fill(0)
  }
}
