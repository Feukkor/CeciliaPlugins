import { useEffect, useRef, useState } from 'react'
import type { ComposerToolbarContext, RendererExtensionContext } from '@acidify/cecilia-plugin-sdk/renderer'
import type { ChatMessage } from '@acidify/cecilia-plugin-sdk/model'
import { Button, Dialog, Spinner, Stack } from '@acidify/cecilia-plugin-sdk/ui'
import { validName, MAX_PNG, packedSize, type Picture, type PictureReport, type PictureResult, type Extracted } from './attachment.ts'
import { AttachmentPreview } from './preview.tsx'
import { call } from './rpc.ts'

type Context = RendererExtensionContext
const bytes = (n: number) => n.toLocaleString('zh-CN') + ' 字节'
// Prefer Chromium's native conversion. Bound fallback argument counts for older hosts.
async function read(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer()) as Uint8Array & { toBase64?(): string }
  if (bytes.toBase64) return bytes.toBase64()
  const chunks = []
  for (let i = 0; i < bytes.length; i += 24576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  }
  return chunks.join('')
}

function fromBase64(data: string) {
  const ctor = Uint8Array as Uint8ArrayConstructor & { fromBase64?(value: string): Uint8Array<ArrayBuffer> }
  if (ctor.fromBase64) return ctor.fromBase64(data)
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function FileField({ label, file, accept, change, disabled }: {
  label: string, file?: File, accept?: string, change: (file?: File) => void, disabled?: boolean,
}) {
  return (
    <label className="inkfold-file">
      <Stack direction="horizontal" justify="between" align="center" gap="sm">
        <strong>{label}</strong>
        <span className="inkfold-help">{file ? bytes(file.size) : !accept && '任意格式'}</span>
      </Stack>
      <input type="file" aria-label={label} accept={accept} disabled={disabled}
        onChange={e => change(e.currentTarget.files?.[0])} />
    </label>
  )
}

export function PictureWriter({ ctx, composer, self, available, statusError, signal, busy, setBusy, close }: {
  ctx: Context, composer: ComposerToolbarContext, self: number, available?: boolean,
  statusError: string, signal: AbortSignal, busy: boolean, setBusy: (busy: boolean) => void, close: () => void,
}) {
  const [cover, setCover] = useState<File>()
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  const total = cover && file ? packedSize(cover.size, file.size, file.name) : 0
  const warning = available === undefined ? statusError || '读取口令中…' :
    !available ? '请在插件设置中填写共享口令并保存。' :
    file && !validName(file.name) ? '请缩短文件名或移除特殊字符。' :
    cover?.size === 0 ? '请选择有效的 PNG 封面。' :
    total > MAX_PNG || (cover?.size ?? 0) > MAX_PNG || (file?.size ?? 0) > MAX_PNG ? '总大小超过 30 MB，请换用较小的文件。' : ''

  async function send() {
    if (busy || warning || !cover || !file || task.current || signal.aborted || composer.disabled) return
    const peer = composer.peer
    task.current = new AbortController()
    const stop = AbortSignal.any([task.current.signal, signal])
    setBusy(true)
    setError('')
    try {
      const [png, data] = await Promise.all([read(cover), read(file)])
      if (stop.aborted) return
      const result = await call<Picture<string>>(ctx, 'packPng', { self, peer, png, file: { name: file.name, data } }, stop)
      if (stop.aborted) return
      if ('error' in result) return setError(result.error)
      const active = ctx.workspace.getActiveChat()
      if (!active?.online || active.peer.scene !== peer.scene || active.peer.uin !== peer.uin ||
          ctx.account.getSelf()?.uin !== self) return setError('会话或账号已变化，已停止发送。')
      const image = fromBase64(result.data.data)
      if (image.length !== total) {
        return setError('插件未能取得完整图片，已停止发送。')
      }
      await ctx.chat.send(peer, [{ type: 'image', format: 'png', width: result.data.width, height: result.data.height, data: image }], { source: 'extension' })
      if (!stop.aborted) {
        composer.notifySent()
        close()
        composer.focus()
      }
    } catch {
      if (!stop.aborted) setError('读取或发送失败，请检查文件、网络和会话。')
    } finally {
      task.current = null
      if (!stop.aborted) setBusy(false)
    }
  }

  return (
    <Stack gap="md">
      <FileField label="公开封面（PNG）" accept=".png" disabled={busy} file={cover}
        change={f => { setCover(f); setError('') }} />
      <FileField label="加密附件" disabled={busy} file={file}
        change={f => { setFile(f); setError('') }} />
      {warning || error ? <div role="alert" className="inkfold-error">{warning || error}</div> :
        <div className="inkfold-help">封面和元数据公开，附件需共享口令。</div>}
      <Stack direction="horizontal" justify="between" align="center" gap="sm">
        <span className="inkfold-help" aria-live="polite">
          {total ? <>合计 {bytes(total)}<br /></> : null}
          {cover && !file && cover.size < MAX_PNG ? '剩余约 ' + bytes(MAX_PNG - cover.size) : '总大小上限 30 MB'}
        </span>
        <Stack direction="horizontal" gap="xs">
          <Button size="sm" variant="ghost" onPress={close} isDisabled={busy}>取消</Button>
          <Button size="sm" variant="primary" isPending={busy} isDisabled={busy || !total || !!warning || composer.disabled}
            onPress={() => void send()}>加密发送</Button>
        </Stack>
      </Stack>
    </Stack>
  )
}

type DisplayFile = Extracted<Uint8Array<ArrayBuffer>>

type ReaderProps = {
  ctx: Context, message: ChatMessage, fileId: string, self: number, lifetime: AbortSignal, close: () => void,
}

function PictureCheck({ ctx }: { ctx: Context }) {
  const [outcome, setOutcome] = useState('')
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  async function check() {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    const value = await call<boolean>(ctx, 'checkPng', undefined, controller.signal)
    if (controller.signal.aborted) return
    setOutcome('error' in value ? value.error : value.data
      ? '公开样本自检通过。'
      : '自检失败（P03），请记录系统和客户端版本。')
    current.current = null
    setBusy(false)
  }
  return (
    <div className="inkfold-help">
      <Button size="sm" variant="ghost" isPending={busy} isDisabled={busy}
        onPress={() => void check()}>图片解密自检</Button>
      <div aria-live="polite">{outcome || '仅测试公开样本，不使用你的口令。'}</div>
    </div>
  )
}

function PictureDetails({ ctx, report, message, self, manual, hash }: {
  ctx: Context,
  report: PictureReport, message: ChatMessage, self: number, manual: boolean, hash?: string,
}) {
  const { peer, sender } = message
  const group = peer.scene === 'group'
  return (
    <div className="inkfold-help inkfold-filename">
      <details>
        <summary>诊断信息</summary>
        <dl className="inkfold-details">
          <dt>原图编号</dt><dd><code>{report.imageId}</code></dd>
          <dt>原图大小</dt><dd>{bytes(report.imageBytes)}</dd>
          <dt>来源</dt><dd>{manual ? '手动选择' : '聊天图片'}</dd>
          <dt>发信人</dt><dd><code>{sender.uin}</code></dd>
          <dt>{group ? '群号' : '收件人'}</dt>
          <dd><code>{group || sender.uin === self ? peer.uin : self}</code></dd>
          {hash && <><dt>附件 SHA-256</dt><dd><code>{hash}</code></dd></>}
        </dl>
        <PictureCheck ctx={ctx} />
      </details>
    </div>
  )
}

function PictureReader({ ctx, message, fileId, self, lifetime, close }: ReaderProps) {
  const [manual, setManual] = useState<File>()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<PictureResult<DisplayFile>>()
  const current = ctx.account.useAccount().self?.uin
  useEffect(() => {
    if (current !== self) { close(); return }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, lifetime])
    async function load() {
      if (manual && manual.size > MAX_PNG) return { error: '原图超过 30 MB。' }
      const source = manual ? { png: await read(manual) } : { fileId }
      signal.throwIfAborted()
      const response: PictureResult<Extracted<string>> = await call<Extracted<string>>(ctx, 'readPng', {
        ...source, self, peer: message.peer, sender: message.sender.uin,
      }, signal)
      signal.throwIfAborted()
      if ('error' in response) return response
      return { report: response.report, data: { ...response.data, data: fromBase64(response.data.data) } }
    }
    void load().catch(() => ({ error: '读取失败，请检查文件。' })).then(value => {
      if (!signal.aborted) setResult(value)
    })
    return () => controller.abort()
  }, [ctx, self, current, message, fileId, manual, lifetime, close, attempt])
  if (current !== self) return null
  return (
    <Dialog isOpen onClose={close} title="图片墨笺" className="inkfold-dialog"
      footer={<Button size="sm" variant="secondary" onPress={close}>收起</Button>}>
      {!result ? <Spinner size="sm" /> : 'error' in result ? (
        <Stack gap="md">
          <div role="alert" className="inkfold-error">{result.error}</div>
          <Button size="sm" variant="secondary" onPress={() => {
            setResult(undefined)
            setManual(undefined)
            setAttempt(n => n + 1)
          }}>重新读取聊天图片</Button>
          <FileField label="选择原图（PNG）" accept=".png" file={manual}
            change={file => { if (file) { setResult(undefined); setManual(file) } }} />
        </Stack>
      ) : <AttachmentPreview file={result.data} />}
      {result?.report && <PictureDetails ctx={ctx} report={result.report} message={message} self={self}
        manual={!!manual} hash={'data' in result ? result.data.sha256 : undefined} />}
    </Dialog>
  )
}

export function registerPictureMenu(ctx: Context, lifetime: AbortSignal) {
  const key = 'inkfold.picture'
  ctx.menus.register('menu.message', {
    id: key, label: '读取图片墨笺',
    when: ({ message, image, recalling }) => !recalling && message?.status === 'sent' &&
      message.peer.scene !== 'dataline' && message.peer.uin > 0 && message.sender.uin > 0 &&
      (image?.type === 'image' || message.segments.filter(s => s.type === 'image').length === 1),
    onAction({ message, image }) {
      const self = ctx.account.getSelf()?.uin
      const target = image?.type === 'image' ? image : message?.segments.find(s => s.type === 'image')
      if (!self || !message || target?.type !== 'image' || lifetime.aborted) return
      ctx.overlays.open(key, ({ close }) => (
        <PictureReader key={message.id + ':' + target.fileId} ctx={ctx} message={message} self={self}
          fileId={target.fileId} lifetime={lifetime} close={close} />
      ))
    },
  })
  ctx.subscriptions.add(() => ctx.overlays.close(key))
}
