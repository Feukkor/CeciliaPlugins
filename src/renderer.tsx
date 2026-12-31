import { useEffect, useMemo, useRef, useState } from 'react'
import {
  defineRendererPlugin, type ComposerToolbarContext, type MessageRowBubbleActionOverrides, type RendererExtensionContext,
} from '@acidify/cecilia-plugin-sdk/renderer'
import type { ChatMessage } from '@acidify/cecilia-plugin-sdk/model'
import { Button, Dialog, Popover, Spinner, Stack, Switch, Tabs, TextArea, Tooltip, toast } from '@acidify/cecilia-plugin-sdk/ui'
import { clean, MAX_BYTES, MAX_NOTE, parseFrame, type Draft, type Estimate, type OpenRequest, type Result } from './wire.ts'
import { forwardedNote, project, type Projection } from './bubble.ts'
import { call } from './rpc.ts'
import { usePictureWriter, registerPictureMenu } from './picture.tsx'
import './styles.css'

type Context = RendererExtensionContext
type ToolProps = { ctx: Context, composer: ComposerToolbarContext, signal: AbortSignal }
type Opened = { note: string, locked: boolean }

// Older hosts expose +1 as a bubble action. Newer hosts provide a separate menu plugin.
const legacyActions: MessageRowBubbleActionOverrides & { onPlusOne: false } = { onPlusOne: false }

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
  const [picture, setPicture] = useState(false)
  const alphabet = config.alphabet === 'compat' ? 'compat' : 'compact'
  const [cover, setCover] = useState('')
  const [note, setNote] = useState('')
  const [available, setAvailable] = useState<boolean>()
  const [locked, setLocked] = useState(false)
  const hideLock = locked && config.showLockWithoutPassphrase === false
  const [size, setSize] = useState<Result<Estimate>>()
  const [measuring, setMeasuring] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const live = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  const sending = useRef(false)
  const peer = composer.peer
  useEffect(() => { panel.current?.querySelector('textarea')?.focus({ preventScroll: true }) }, [])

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
    if (!cover.trim() || !note.trim()) {
      setSize(undefined)
      setMeasuring(false)
      return
    }
    setMeasuring(true)
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const draft: Draft = { cover, note, alphabet, locked }
      const result = await call<Estimate>(ctx, 'measure', draft)
      if (!cancelled) {
        setSize(result)
        setMeasuring(false)
      }
    }, 150)
    const cancel = () => { cancelled = true; window.clearTimeout(timer) }
    signal.addEventListener('abort', cancel, { once: true })
    return () => { cancel(); signal.removeEventListener('abort', cancel) }
  }, [ctx, cover, note, alphabet, signal, locked])

  const ready = available !== undefined && !measuring && size && 'data' in size && size.data.fits
  const warning = error || (size && ('error' in size ? size.error : !size.data.fits ? '消息过长，请缩短后再发。' : ''))
  const pic = usePictureWriter({
    ctx, composer, signal, self, available,
    statusError: available === undefined ? error : '', busy, setBusy, close,
  })
  const textStatus = size && 'data' in size ? {
    text: `≤ ${size.data.bytes} / ${MAX_BYTES} 字节`,
    title: `${size.data.symbols} 个字符`,
    ratio: size.data.bytes / MAX_BYTES,
    over: !size.data.fits,
  } : {
    text: '关闭后清空草稿',
    title: undefined,
    ratio: 0,
    over: false,
  }
  const status = picture ? pic.status : textStatus
  const percent = Math.min(100, Math.max(0, status.ratio * 100))

  async function send() {
    if (!ready || sending.current || composer.disabled || signal.aborted) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await call<string>(ctx, 'seal', { cover, note, alphabet, locked, hideLock, self, peer })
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
    <div className="inkfold-write" ref={panel}>
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between">
          <Tabs size="sm" aria-label="墨笺载体" selectedKey={picture ? 'picture' : 'text'}
            onSelectionChange={key => { if (!busy) setPicture(key === 'picture') }}
            items={[{ id: 'text', label: '文字' }, { id: 'picture', label: '图片' }]} />
          {!picture && <span className="inkfold-help">{alphabet === 'compact' ? '紧凑模式' : '兼容模式'}</span>}
        </Stack>
        <div className="inkfold-panes">
          <div className="inkfold-pane" data-inactive={picture ? '' : undefined}
            aria-hidden={picture || undefined} inert={picture || undefined}>
            <Stack gap="md">
              <TextArea rows={2} label="公开文字" value={cover}
                isDisabled={busy} onChange={value => setCover(value.slice(0, MAX_BYTES + 1))} />
              <TextArea rows={3} label="隐藏内容" value={note}
                isDisabled={busy} className="inkfold-secret" onChange={value => setNote(value.slice(0, MAX_NOTE + 1))} />
              <div className="inkfold-security">
                {available && (
                  <Switch size="sm" isSelected={locked} onChange={setLocked} isDisabled={busy}>使用共享口令</Switch>
                )}
                {warning ? <div role="alert" className="inkfold-error">{warning}</div> : (
                  <div className="inkfold-help">
                    {available === undefined ? '读取口令中…' : locked
                      ? (hideLock ? '仅口令匹配时显示小锁。' : '') + '持有口令的人也能阅读合并转发。'
                      : '未使用口令，知道会话和发信人号码即可读取。'}
                  </div>
                )}
              </div>
            </Stack>
          </div>
          <div className="inkfold-pane" data-inactive={!picture ? '' : undefined}
            aria-hidden={!picture || undefined} inert={!picture || undefined}>
            {pic.fields}
          </div>
        </div>
        <Stack direction="horizontal" align="center" justify="between" gap="sm">
          <div className="inkfold-help inkfold-status">
            <span className="inkfold-status-text" aria-live="polite" title={status.title}>
              {status.text}
            </span>
            <div className="inkfold-meter" role="progressbar" aria-label={picture ? '图片容量' : '消息容量'}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
              <div className="inkfold-meter-fill" data-over={status.over ? '' : undefined}
                style={{ inlineSize: percent + '%' }} />
            </div>
          </div>
          <Stack direction="horizontal" gap="xs" className="inkfold-actions">
            <Button size="sm" variant="ghost" onPress={close} isDisabled={busy}>取消</Button>
            <Button size="sm" variant="primary" isPending={busy}
              isDisabled={busy || composer.disabled || !(picture ? pic.ready : ready)}
              onPress={() => void (picture ? pic.send() : send())}>加密发送</Button>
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

function Reader({ ctx, request }: { ctx: Context, request: OpenRequest }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result<Opened>>()

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void call<Opened>(ctx, 'open', request, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult(value)
    })
    return () => controller.abort()
  }, [ctx, open, request])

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
          {!result ? <Spinner size="sm" /> :
            'error' in result ? <div role="alert" className="inkfold-error">{result.error}</div> : (
              <Stack gap="sm">
                <div className="inkfold-note" dir="auto">{result.data.note}</div>
                <div className="inkfold-help">
                  {result.data.locked ? '共享口令验证通过' : '未使用共享口令'}
                </div>
              </Stack>
            )}
        </Dialog>
      )}
    </>
  )
}

function Hint() {
  const label = '此消息包含加密内容'
  return (
    <Tooltip content={label}>
      <Button size="sm" isIconOnly variant="ghost" className="inkfold-read inkfold-hint"
        aria-label={label} onPress={() => toast(label)}><Lock /></Button>
    </Tooltip>
  )
}

async function verify(ctx: Context, request: OpenRequest, signal: AbortSignal) {
  const result = await call<boolean>(ctx, 'canRead', request, signal)
  return 'data' in result && result.data
}

function CheckedReader({ ctx, request, hideLock }: { ctx: Context, request: OpenRequest, hideLock: boolean }) {
  const [valid, setValid] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void verify(ctx, request, controller.signal).then(ok => {
      if (!controller.signal.aborted) setValid(ok)
    })
    return () => controller.abort()
  }, [ctx, request])
  if (valid) return <Reader ctx={ctx} request={request} />
  return hideLock ? null : <Hint />
}

function ReadSlot({ ctx, message, text, forwarded = false }: {
  ctx: Context, message: ChatMessage, text: string, forwarded?: boolean,
}) {
  const self = ctx.account.useAccount().self?.uin
  const { scene, uin } = message.peer
  const sender = message.sender.uin
  const request = useMemo<OpenRequest | undefined>(() => !self ? undefined : forwarded
    ? { self, text, forwarded: true }
    : { self, text, peer: { scene, uin }, sender }, [self, text, forwarded, scene, uin, sender])
  const frame = parseFrame(text)
  if (!frame || !request) return null
  if (forwarded && !frame.portable) return <Hint />
  const key = JSON.stringify(request)
  if (frame.hideLock || forwarded) {
    return <CheckedReader key={key} ctx={ctx} request={request} hideLock={frame.hideLock} />
  }
  return <Reader key={key} ctx={ctx} request={request} />
}

// The preview may be truncated. Inspect the displayed bundle up to the first permitted hint.
function ForwardHint({ ctx, resId, self, lifetime }: {
  ctx: Context, resId: string, self: number, lifetime: AbortSignal,
}) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, lifetime])
    async function inspect() {
      const records = await ctx.chat.getForwardedMessages(resId, { signal })
      for (const { segments } of records) {
        if (signal.aborted) return
        const note = forwardedNote(segments)
        if (!note) continue
        if (!note.hideLock || await verify(ctx, { self, text: note.text, forwarded: true }, signal)) {
          if (!signal.aborted) setVisible(true)
          return
        }
      }
    }
    // Expired or unavailable forwards must leave the native card usable.
    void inspect().catch(() => {})
    return () => controller.abort()
  }, [ctx, resId, self, lifetime])
  return visible ? <Hint /> : null
}

function CardSlot({ ctx, resId, lifetime }: { ctx: Context, resId: string, lifetime: AbortSignal }) {
  const self = ctx.account.useAccount().self?.uin
  return self ? <ForwardHint key={self + ':' + resId} ctx={ctx} resId={resId} self={self} lifetime={lifetime} /> : null
}

export default defineRendererPlugin({
  activate(ctx) {
    const lifetime = new AbortController()
    ctx.subscriptions.add(() => lifetime.abort())
    registerPictureMenu(ctx, lifetime.signal)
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
        !selecting && !recalling && message.status === 'sent' &&
        (originals.has(message) || message.segments.some(s => s.type === 'forward' && s.resId)),
      render: ({ message }) => {
        const text = originals.get(message)
        if (text) return <ReadSlot key={message.id} ctx={ctx} message={message} text={text} />
        const card = message.segments.find(s => s.type === 'forward')
        return card?.resId && <CardSlot ctx={ctx} resId={card.resId} lifetime={lifetime.signal} />
      },
    })
    // The static forward viewer skips message.beside but still runs segment
    // renderers. Cecilia 0.29.2 uses a synthetic peer and sender in this view.
    ctx.messages.registerSegmentRenderer({
      id: 'inkfold.forward', segmentType: 'text',
      match(segment, { message }) {
        return !!message && message.status === 'sent' && message.peer.uin === 0 && message.sender.uin === 0 &&
          segment.type === 'text' && /[\u2060\u2063]$/u.test(segment.text) &&
          !!forwardedNote(message.segments)
      },
      render({ message, renderDefault }) {
        const note = message && forwardedNote(message.segments)
        if (!message || !note) return renderDefault()
        return <>{renderDefault()}<ReadSlot ctx={ctx} message={message} text={note.text} forwarded /></>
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
