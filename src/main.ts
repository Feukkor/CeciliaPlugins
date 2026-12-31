import { createHash } from 'node:crypto'
import { defineMainPlugin } from '@acidify/cecilia-plugin-sdk/main'
import { checkPictureCompatibility, packPng, unpackPng } from './png.ts'
import { MAX_PNG, type PackInput, type ReadInput, type PictureReport } from './attachment.ts'
import { canRead, measure, NoteError, openNote, seal } from './codec.ts'
import type { Draft, OpenRequest, Result, SealRequest } from './wire.ts'

// Extension RPC is JSON on Cecilia 0.29.3. Keep the chat/media APIs binary.
function decode(value: string) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_PNG / 3) * 4) {
    throw new NoteError('图片或附件超过 30 MB。')
  }
  return Buffer.from(value, 'base64')
}
const encode = (data: Uint8Array) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64')

function identifyImage(data: Uint8Array): PictureReport {
  return { imageId: createHash('sha256').update(data).digest('hex').slice(0, 16), imageBytes: data.length }
}

async function guarded<T>(job: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { data: await job() }
  } catch (error) {
    return { error: error instanceof NoteError ? error.message : '本机处理失败，请检查账号和插件设置。' }
  }
}

export default defineMainPlugin({
  activate(ctx) {
    const password = async () => (await ctx.secrets.get('passphrase'))?.trim()
    const checkAccount = (self: number) => {
      if (ctx.account.getStatus().uin !== self) throw new NoteError('当前账号已变化，请重新打开墨笺。')
    }

    ctx.rpc.handle('checkPng', () => guarded(checkPictureCompatibility))
    ctx.rpc.handle('status', () => guarded(async () => Boolean(await password())))
    ctx.rpc.handle('packPng', (input: PackInput<string>, signal) => guarded(async () => {
      checkAccount(input.self)
      const pass = await password()
      signal.throwIfAborted()
      const image = await packPng({
        ...input, png: decode(input.png), file: { name: input.file.name, data: decode(input.file.data) },
      }, pass)
      signal.throwIfAborted()
      checkAccount(input.self)
      return { ...image, data: encode(image.data), report: identifyImage(image.data) }
    }))
    ctx.rpc.handle('readPng', async (input: ReadInput<string>, signal) => {
      let report: PictureReport | undefined
      const response = await guarded(async () => {
        checkAccount(input.self)
        const pass = await password()
        if (!pass) throw new NoteError('请先在墨笺设置中填写共享口令。')
        const data = 'png' in input ? decode(input.png) : (await ctx.media.read(
          { type: 'image', fileId: input.fileId }, { maxBytes: MAX_PNG, signal },
        ).catch(() => { throw new NoteError('无法读取聊天原图，请下载原图后手动选择。') })).data
        signal.throwIfAborted()
        checkAccount(input.self)
        report = identifyImage(data)
        const result = await unpackPng(input, data, pass)
        signal.throwIfAborted()
        checkAccount(input.self)
        return { ...result, data: encode(result.data) }
      })
      return { ...response, report }
    })
    ctx.rpc.handle('measure', (draft: Draft) => guarded(() => measure(draft)))
    // Only one background PBKDF2 job at a time, leaving capacity for explicit opens.
    let pending = Promise.resolve()
    ctx.rpc.handle('canRead', (input: OpenRequest, signal) => {
      const result = pending.then(() => guarded(async () => {
        if (signal.aborted) return false
        checkAccount(input.self)
        const allowed = await canRead(input, await password())
        checkAccount(input.self)
        return !signal.aborted && allowed
      }))
      pending = result.then(() => {})
      return result
    })
    ctx.rpc.handle('seal', (input: SealRequest) => guarded(async () => {
      checkAccount(input.self)
      const text = await seal(input, input.locked ? await password() : undefined)
      checkAccount(input.self)
      return text
    }))
    ctx.rpc.handle('open', (input: OpenRequest) => guarded(async () => {
      checkAccount(input.self)
      const result = await openNote(input, await password())
      checkAccount(input.self)
      return result
    }))
  },
})
