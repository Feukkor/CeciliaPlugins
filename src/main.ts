import { defineMainPlugin } from '@acidify/cecilia-plugin-sdk/main'
import { canRead, measure, NoteError, openNote, seal } from './codec.ts'
import type { Draft, OpenRequest, Result, SealRequest } from './wire.ts'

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

    ctx.rpc.handle('status', () => guarded(async () => Boolean(await password())))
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
