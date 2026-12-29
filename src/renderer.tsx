import { useEffect, useRef, useState } from 'react'
import {
  defineRendererPlugin, type ComposerToolbarContext, type MessageRowBubbleActionOverrides, type RendererExtensionContext,
} from '@acidify/cecilia-plugin-sdk/renderer'
import type { ChatMessage } from '@acidify/cecilia-plugin-sdk/model'
import { Button, Chip, Dialog, Popover, Spinner, Stack, Switch, TextArea } from '@acidify/cecilia-plugin-sdk/ui'
import { clean, MAX_BYTES, MAX_NOTE, type Draft, type Estimate, type Result } from './wire.ts'
import { project, type Projection } from './bubble.ts'
import './styles.css'

type Context = RendererExtensionContext
type ToolProps = { ctx: Context, composer: ComposerToolbarContext, signal: AbortSignal }
type Opened = { note: string, locked: boolean }

// Older hosts expose +1 as a bubble action. Newer hosts provide a separate menu plugin.
const legacyActions: MessageRowBubbleActionOverrides & { onPlusOne: false } = { onPlusOne: false }

async function call<T>(ctx: Context, method: string, payload?: unknown): Promise<Result<T>> {
  try {
    return await ctx.rpc.mutate<Result<T>>(method, payload)
  } catch {
    return { error: '无法连接墨笺，请检查插件是否已启用。' }
  }
}

function Lock({ className }: { className?: string }) {
  return (
    <svg className={className} width="17" height="17" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <rect x="4.5" y="10" width="15" height="11" rx="3" />
      <path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2" />
    </svg>
  )
}

function WritePanel({ ctx, composer, signal, self, close }: ToolProps & { self: number, close: () => void }) {
  const config = ctx.config.useConfig()
  const alphabet = config.alphabet === 'compat' ? 'compat' : 'compact'
  const [cover, setCover] = useState('')
  const [note, setNote] = useState('')
  const [available, setAvailable] = useState<boolean>()
  const [locked, setLocked] = useState(false)
  const [size, setSize] = useState<Result<Estimate>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const live = useRef(false)
  const sending = useRef(false)
  const peer = composer.peer

  useEffect(() => {
    live.current = true
    let cancelled = false
    void call<boolean>(ctx, 'status').then(result => {
      if (cancelled) return
      if ('error' in result) setError(result.error)
      else {
        setAvailable(result.data)
        setLocked(result.data)
      }
    })
    return () => { cancelled = true; live.current = false }
  }, [ctx])

  useEffect(() => {
    setSize(undefined)
    if (!cover.trim() || !note.trim()) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const draft: Draft = { cover, note, alphabet }
      const result = await call<Estimate>(ctx, 'measure', draft)
      if (!cancelled) setSize(result)
    }, 150)
    const cancel = () => { cancelled = true; window.clearTimeout(timer) }
    signal.addEventListener('abort', cancel, { once: true })
    return () => { cancel(); signal.removeEventListener('abort', cancel) }
  }, [ctx, cover, note, alphabet, signal])

  const ready = available !== undefined && size && 'data' in size && size.data.fits
  const warning = error || (size && ('error' in size ? size.error : !size.data.fits ? '消息过长，请缩短后再发。' : ''))

  async function send() {
    if (!ready || sending.current || composer.disabled || signal.aborted) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await call<string>(ctx, 'seal', { cover, note, alphabet, locked, self, peer })
      if (!live.current || signal.aborted) return
      if ('error' in result) return setError(result.error)
      const active = ctx.workspace.getActiveChat()
      if (!active?.online || active.peer.scene !== peer.scene || active.peer.uin !== peer.uin ||
          ctx.account.getSelf()?.uin !== self) return setError('会话或账号已变化，已停止发送。')
      await ctx.chat.send(peer, [{ type: 'text', text: result.data }], { source: 'extension' })
      if (live.current && !signal.aborted) {
        composer.notifySent()
        close()
        composer.focus()
      }
    } catch {
      if (live.current) setError('未能提交，请检查网络和当前会话。')
    } finally {
      sending.current = false
      if (live.current) setBusy(false)
    }
  }

  return (
    <div className="inkfold-write">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between">
          <strong>写墨笺</strong>
          <Chip size="sm" variant="soft">{alphabet === 'compact' ? '紧凑' : '兼容'}</Chip>
        </Stack>
        <TextArea rows={2} label="公开文字" placeholder="所有人都能看到" value={cover}
          isDisabled={busy} onChange={value => setCover(value.slice(0, MAX_BYTES + 1))} />
        <TextArea rows={3} label="隐藏内容" placeholder="打开墨笺后才能看到" value={note}
          isDisabled={busy} className="inkfold-secret" onChange={value => setNote(value.slice(0, MAX_NOTE + 1))} />
        <div className="inkfold-security">
          {available && (
            <Switch size="sm" isSelected={locked} onChange={setLocked} isDisabled={busy}>使用共享口令</Switch>
          )}
          <div className="inkfold-help">
            {available === undefined ? (error ? '' : '正在读取口令状态…') : locked
              ? '接收方需设置相同口令，并在原会话中打开。'
              : '仅绑定会话和发信人。知道相关号码的人可解读，请勿用于保密。'}
          </div>
        </div>
        {warning && <div role="alert" className="inkfold-error">{warning}</div>}
        <Stack direction="horizontal" align="center" justify="between" gap="sm">
          <span className="inkfold-help" aria-live="polite">
            {size && 'data' in size
              ? <>共 {size.data.symbols} 个字符<br />≤ {size.data.bytes} / {MAX_BYTES} 字节</>
              : '关闭后清空草稿'}
          </span>
          <Stack direction="horizontal" gap="xs">
            <Button size="sm" variant="ghost" onPress={close} isDisabled={busy}>取消</Button>
            <Button size="sm" variant="primary" isDisabled={!ready || busy || composer.disabled}
              isPending={busy} onPress={() => void send()}>加密发送</Button>
          </Stack>
        </Stack>
      </Stack>
    </div>
  )
}

function Tool({ ctx, composer, signal }: ToolProps) {
  const { self, online } = ctx.account.useAccount()
  const [open, setOpen] = useState(false)
  if (composer.peer.scene === 'dataline') return null
  return (
    <Popover isOpen={open} onOpenChange={setOpen} placement={composer.placement} offset={10}
      aria-label="写墨笺"
      trigger={
        <Button size="sm" variant="ghost" isIconOnly isDisabled={composer.disabled || !self || !online}
          aria-label="写墨笺" className={open ? 'inkfold-tool inkfold-active' : 'inkfold-tool'}>
          <Lock />
        </Button>
      }>
      {open && self && <WritePanel key={self.uin} ctx={ctx} composer={composer} signal={signal}
        self={self.uin} close={() => setOpen(false)} />}
    </Popover>
  )
}

function Reader({ ctx, message, text, account }: {
  ctx: Context, message: ChatMessage, text: string, account?: number,
}) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result<Opened>>()
  const { scene, uin } = message.peer
  const sender = message.sender.uin

  useEffect(() => {
    if (!open || !account) return
    let cancelled = false
    const request = { self: account, peer: { scene, uin }, sender, text }
    void call<Opened>(ctx, 'open', request).then(value => {
      if (!cancelled) setResult(value)
    })
    return () => { cancelled = true }
  }, [ctx, open, account, scene, uin, sender, text])

  function close() {
    setOpen(false)
    setResult(undefined)
  }

  return (
    <>
      <Button size="sm" isIconOnly variant="ghost" aria-label="打开墨笺"
        className="inkfold-read" onPress={() => setOpen(true)}><Lock /></Button>
      {open && (
        <Dialog isOpen onClose={close} title="墨笺" className="inkfold-dialog"
          footer={<Button size="sm" variant="secondary" onPress={close}>收起</Button>}>
          {!account ? <span>请先登录。</span> : !result ? <Spinner size="sm" /> :
            'error' in result ? <div role="alert" className="inkfold-error">{result.error}</div> : (
              <Stack gap="sm">
                <div className="inkfold-note" dir="auto">{result.data.note}</div>
                <div className="inkfold-help">
                  {result.data.locked ? '共享口令 · 已通过验证' : '仅绑定会话和发信人 · 未使用共享口令'}
                </div>
              </Stack>
            )}
        </Dialog>
      )}
    </>
  )
}

function ReadSlot({ ctx, message, text }: { ctx: Context, message: ChatMessage, text: string }) {
  const account = ctx.account.useAccount().self?.uin
  return <Reader key={account} account={account} ctx={ctx} message={message} text={text} />
}

export default defineRendererPlugin({
  activate(ctx) {
    const lifetime = new AbortController()
    ctx.subscriptions.add(() => lifetime.abort())
    const projections = new WeakMap<ChatMessage, Projection>()
    const originals = new WeakMap<ChatMessage, string>()
    ctx.composer.registerToolbarButton({
      id: 'inkfold.write', label: '写墨笺', defaultSide: 'left',
      renderIcon: className => <Lock className={className} />,
      render: composer => <Tool key={composer.peer.scene + composer.peer.uin} ctx={ctx}
        composer={composer} signal={lifetime.signal} />,
    })
    ctx.messages.registerRowRenderer({
      id: 'inkfold.cover',
      match(message) {
        if (message.status === 'recalled') return false
        if (projections.has(message)) return true
        const view = project(message)
        if (!view) return false
        projections.set(message, view)
        if (view.text) originals.set(view.display, view.text)
        return true
      },
      render({ message, renderBubble, renderDefault }) {
        const view = projections.get(message)
        if (!view) return renderDefault()
        return renderBubble({ message: view.display, actions: legacyActions })
      },
    })
    ctx.slots.register('message.beside', {
      id: 'inkfold.read',
      when: ({ message, selecting, recalling }) =>
        !selecting && !recalling && message.status === 'sent' && originals.has(message),
      render: ({ message }) => {
        const text = originals.get(message)
        return text && <ReadSlot key={message.id} ctx={ctx} message={message} text={text} />
      },
    })
    ctx.messages.registerInlineRule({ id: 'inkfold.clean-quotes', transformText: clean })
    ctx.messages.onBeforeSend(draft => {
      if (draft.source !== 'composer') return { action: 'continue' }
      let changed = false
      const content = draft.content.map(segment => {
        if (segment.type !== 'text') return segment
        const text = clean(segment.text)
        if (text === segment.text) return segment
        changed = true
        return { ...segment, text }
      })
      return changed ? { action: 'continue', content } : { action: 'continue' }
    })
  },
})
