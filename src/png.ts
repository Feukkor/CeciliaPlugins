import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { binding, keyFor, NoteError } from './codec.ts'
import { validName, MAX_PNG, packedSize, type Extracted, type PackInput, type Picture, type ReadInput } from './attachment.ts'
import { IV, TAG } from './wire.ts'

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const kind = 'ifLD'
const maxChunks = 100_000
const version = 1
const tooBig = '封装后的图片不能超过 30 MB。'
const invalid = 'PNG 结构或校验有误，请使用未编辑的原图。'

function scan(data: Uint8Array) {
  if (!(data instanceof Uint8Array) || data.length > MAX_PNG) throw new NoteError(tooBig)
  const png = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (!png.subarray(0, 8).equals(signature)) throw new NoteError('需要 PNG 原图，当前图片可能已被转码。')
  let width = 0, height = 0, image = false, count = 0
  let frame: Buffer | undefined
  const hash = createHash('sha256').update(signature)
  for (let pos = 8; pos + 12 <= png.length;) {
    const size = png.readUInt32BE(pos)
    const end = pos + 12 + size
    const type = png.toString('latin1', pos + 4, pos + 8)
    if (end > png.length || ++count > maxChunks || !/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type) ||
        crc32(png.subarray(pos + 4, end - 4)) !== png.readUInt32BE(end - 4)) throw new NoteError(invalid)
    if (type === kind) {
      if (frame) throw new NoteError('图片含重复的墨笺数据块。')
      frame = png.subarray(pos + 8, end - 4)
    } else hash.update(png.subarray(pos, end))
    if (pos === 8 && type !== 'IHDR') throw new NoteError(invalid)
    if (type === 'IHDR') {
      if (pos !== 8 || size !== 13) throw new NoteError(invalid)
      width = png.readUInt32BE(pos + 8)
      height = png.readUInt32BE(pos + 12)
      if (!width || !height || width * height > 100_000_000) throw new NoteError('请使用不超过一亿像素的 PNG。')
    }
    if (type === 'IDAT' && size) image = true
    if (type === 'IEND') {
      if (!image || size || end !== png.length) throw new NoteError(invalid)
  return { png, width, height, frame, count, digest: hash.digest() }
    }
    pos = end
  }
  throw new NoteError(invalid)
}

// Public fixture produced independently with Web Crypto, one-shot AES-GCM.
// This check never reads the active account, user credentials or message data.
export async function checkPictureCompatibility(): Promise<boolean> {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAzaWZMRAFP8TejSJBRc+N7S8ydhBNz/5y3nerrWUd25l6raQ8Koo+ft1kNiPubDm7oeI7urX/NTiClDgMAAAAASUVORK5CYII=',
    'base64',
  )
  try {
    const opened = await unpackPng({
      peer: { scene: 'group', uin: 20001 }, self: 10002, sender: 10001, png,
    }, png, 'Public vector / 墨笺 🌙')
    return opened.name === 'ok.txt' && Buffer.from(opened.data).equals(Buffer.from('Inkfold PNG v1'))
  } catch {
    return false
  }
}

function scopeFor(input: PackInput | ReadInput<unknown>, sender: number, password?: string) {
  if (!password?.trim()) throw new NoteError('图片墨笺需要在插件设置中填写共享口令。')
  return 'inkfold/png/1/' + binding(input.peer, input.self, sender)
}

export async function packPng(input: PackInput, password?: string): Promise<Picture> {
  const scope = scopeFor(input, input.self, password)
  const { name, data } = input.file
  if (!validName(name) || !(data instanceof Uint8Array)) throw new NoteError('请检查附件数据和文件名。')
  const length = packedSize(input.png.length, data.length, name)
  if (length > MAX_PNG) throw new NoteError(tooBig)
  const { png, width, height, frame, count, digest } = scan(input.png)
  if (count >= maxChunks) throw new NoteError('PNG 数据块过多，请换用其他封面。')
  if (frame) throw new NoteError('这张封面已有图片墨笺，请换用原始 PNG。')
  const nonce = randomBytes(IV)
  const key = await keyFor(scope, nonce, password)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(digest)
    const header = Buffer.alloc(2 + Buffer.byteLength(name))
    header.writeUInt16BE(header.length - 2)
    header.write(name, 2)
    // Preserve the original compressed pixel stream and every existing chunk.
    const out = Buffer.allocUnsafe(length)
    const start = png.length - 12
    png.copy(out, 0, 0, start)
    out.writeUInt32BE(length - png.length - 12, start)
    out.write(kind, start + 4)
    out[start + 8] = version
    let offset = start + 9
    for (const part of [nonce, cipher.update(header), cipher.update(data), cipher.final(), cipher.getAuthTag()]) {
      offset += part.copy(out, offset)
    }
    if (offset !== length - 16) throw new NoteError(invalid)
    out.writeUInt32BE(crc32(out.subarray(start + 4, offset)), offset)
    png.copy(out, offset + 4, start)
    return { data: new Uint8Array(out.buffer, out.byteOffset, length), width, height }
  } finally {
    key.fill(0)
  }
}

export async function unpackPng(input: ReadInput<unknown>, data: Uint8Array, password?: string): Promise<Extracted> {
  const scope = scopeFor(input, input.sender, password)
  const { frame, digest } = scan(data)
  if (!frame) throw new NoteError('未找到图片墨笺，请确认使用的是原图。')
  if (frame.length <= 1 + IV + TAG + 2 || frame[0] !== version) throw new NoteError('图片墨笺版本不支持或内容损坏。')
  const nonce = frame.subarray(1, 1 + IV)
  const key = await keyFor(scope, nonce, password)
  let body: Buffer | undefined
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
    cipher.setAAD(digest)
    cipher.setAuthTag(frame.subarray(-TAG))
    try {
      body = cipher.update(frame.subarray(1 + IV, -TAG))
      cipher.final()
    } catch {
      throw new NoteError('图片验证失败（P01）。请核对共享口令、原图编号和会话。')
    }
    const end = 2 + body.readUInt16BE()
    if (end > body.length || end > 257) throw new Error()
    const name = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(2, end))
    if (!validName(name)) throw new Error()
    const bytes = new Uint8Array(body.subarray(end))
    return { name, data: bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
  } catch (error) {
    if (error instanceof NoteError) throw error
    throw new NoteError('附件解析失败（P02）。请核对双方的墨笺版本。')
  } finally {
    key.fill(0)
    body?.fill(0)
  }
}
