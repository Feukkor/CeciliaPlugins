import type { RendererExtensionContext } from '@acidify/cecilia-plugin-sdk/renderer'
import type { Result } from './wire.ts'

export async function call<T>(ctx: RendererExtensionContext, method: string, payload?: unknown, signal?: AbortSignal): Promise<Result<T>> {
  try {
    return await ctx.rpc.mutate<Result<T>>(method, payload, { signal })
  } catch {
    return { error: '无法连接墨笺，请检查插件是否已启用。' }
  }
}
