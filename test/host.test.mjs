import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import React, { createElement as h, act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import main from '../dist/main.mjs'

const dom = new JSDOM('<div id="root"></div>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')

function wrapper({ children }) { return h('div', null, children) }
const ui = {
  Tabs: props => h('div', { role: 'tablist' }, props.items.map(item => h('button', {
    key: item.id, role: 'tab', 'aria-selected': item.id === props.selectedKey,
    onClick: () => props.onSelectionChange(item.id),
  }, item.label))),
  Chip: wrapper, Stack: wrapper, Tooltip: wrapper, Spinner: () => h('span', null, '…'),
  Button: props => h('button', {
    'aria-label': props['aria-label'], onClick: props.onPress, disabled: props.isDisabled,
  }, props.children),
  Popover: props => h('section', null, React.cloneElement(props.trigger, {
    onPress: () => props.onOpenChange(!props.isOpen),
  }), props.isOpen && props.children),
  TextArea: props => h('textarea', {
    value: props.value, 'aria-label': props.label, disabled: props.isDisabled,
    onChange: e => props.onChange(e.target.value),
  }),
  Switch: props => h('input', { type: 'checkbox', checked: props.isSelected, onChange: e => props.onChange(e.target.checked) }),
  Dialog: props => h('article', null, props.children, props.footer),
}
globalThis.__CECILIA_SDK__ = { React, h, jsxRuntime, ui, version: 1, toast: () => {} }
const { default: renderer } = await import('../dist/renderer.mjs')
const root = createRoot(document.querySelector('#root'))

function mockHost() {
  let self = 10001
  let peer = { scene: 'group', uin: 9090 }
  let password
  const outgoing = []
  const handlers = new Map()
  const entries = new Map()
  const disposables = []
  function register(name, value) {
    assert.ok(!entries.has(name))
    entries.set(name, value)
  }
  const context = {
    subscriptions: { add: callback => disposables.push(callback) },
    composer: { registerToolbarButton: value => register('button', value) },
    messages: {
      registerRowRenderer: value => register('row', value),
      registerSegmentRenderer: value => register('segment', value),
      registerInlineRule: value => register('inline', value),
      onBeforeSend: value => register('before', value),
    },
    slots: { register },
    menus: { register },
    overlays: {
      open(key, render) { root.render(render({ close: () => root.render(null) })) },
      close() {},
    },
    config: { useConfig: () => ({ alphabet: 'compact' }) },
    account: {
      getSelf: () => ({ uin: self }),
      useAccount: () => ({ self: { uin: self }, online: true }),
    },
    rpc: { mutate: async (method, payload, options) => {
      const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
      return clone(await handlers.get(method)(clone(payload), options?.signal ?? new AbortController().signal))
    } },
    chat: { send: async (dest, content, options) => {
      const result = entries.get('before')({ peer: dest, content, source: options.source })
      outgoing.push({ peer: dest, sender: { uin: self }, status: 'sent', id: 1, segments: result.content ?? content })
    } },
    workspace: { getActiveChat: () => ({ peer, online: true }) },
  }
  return {
    entries, outgoing, context, handlers,
    dispose() { while (disposables.length) disposables.pop()() },
    set self(v) { self = v },
    set peer(v) { peer = v },
    set password(v) { password = v },
    async activate() {
      await main.activate({
        media: { read: (...args) => context.media.read(...args) },
        rpc: { handle: (name, handler) => handlers.set(name, handler) },
        secrets: { get: async key => { assert.equal(key, 'passphrase'); return password } },
        account: { getStatus: () => ({ uin: self }) },
      })
      await renderer.activate(context)
    },
    async showTool() {
      const composer = { peer, disabled: false, placement: 'top start', notifySent() {}, focus() {} }
      await act(async () => root.render(entries.get('button').render(composer)))
    },
    async unmount() {
      this.dispose()
      await act(async () => root.render(null))
      // Cecilia adds SDK registrations to the extension's own disposable bag.
      entries.clear()
      handlers.clear()
    },
  }
}
const body = () => document.body.textContent
function button(label) {
  const b = Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === label || b.textContent === label)
  assert.ok(b, 'Missing button ' + label + ' in ' + body())
  return b
}
async function click(label) {
  const b = button(label)
  assert.ok(!b.disabled, label + ' disabled')
  await act(async () => b.click())
}
async function fill(label, value) {
  const field = document.querySelector('textarea[aria-label="' + label + '"]')
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  await act(async () => {
    set.call(field, value)
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}
async function waitFor(condition) {
  for (let n = 0; n < 100; n++) {
    if (condition()) return
    await act(async () => delay(25))
  }
  assert.fail('UI timeout ' + body())
}

test('built SDK modules / toolbar to recipient, default copy and reveal on demand', async () => {
  const host = mockHost()
  const cover = '稍后见 👨‍👩‍👧'
  const note = '东门附近等我\n带上水'
  host.password = 'A test passphrase shared between two mock accounts'
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  assert.equal(document.querySelector('input').checked, true)
  assert.ok(button('加密发送').disabled)
  const meter = () => document.querySelector('[role="progressbar"]')
  assert.equal(meter().getAttribute('aria-valuenow'), '0')
  await fill('公开文字', cover)
  await fill('隐藏内容', note)
  await waitFor(() => !button('加密发送').disabled)
  assert.ok(Number(meter().getAttribute('aria-valuenow')) > 0)
  await fill('隐藏内容', 'x'.repeat(4097))
  await waitFor(() => body().includes('4096'))
  assert.equal(meter().getAttribute('aria-valuenow'), '0')
  await fill('隐藏内容', note)
  await waitFor(() => !button('加密发送').disabled)
  await click('加密发送')
  await waitFor(() => host.outgoing.length === 1)
  assert.equal(document.querySelectorAll('textarea').length, 0)
  const message = host.outgoing[0]
  assert.equal(message.segments.length, 1)
  assert.ok(!JSON.stringify(message).includes('东门'))
  assert.equal(host.entries.get('inline').transformText(message.segments[0].text), cover)
  const pasted = host.entries.get('before')({ source: 'composer', content: message.segments })
  assert.deepEqual(pasted.content, [{ type: 'text', text: cover }])
  host.self = 10002
  const row = host.entries.get('row')
  assert.ok(row.match(message))
  const bubble = row.render({ message, renderBubble: options => options })
  assert.equal(bubble.actions.onPlusOne, false)
  assert.deepEqual(bubble.message.segments, [{ type: 'text', text: cover }])
  const slot = host.entries.get('message.beside')
  const props = { message: bubble.message, selecting: false, recalling: false }
  assert.ok(slot.when(props))
  assert.ok(!slot.when({ ...props, selecting: true }))
  await act(async () => root.render(slot.render(props)))
  assert.ok(!body().includes(note))
  await click('打开墨笺')
  await waitFor(() => body().includes(note))
  await click('收起')
  assert.ok(!body().includes(note))
  host.password = undefined
  await click('打开墨笺')
  await waitFor(() => body().includes('需要共享口令'))
  assert.ok(!body().includes(note))
  await host.unmount()
  await host.activate()
  assert.equal(host.handlers.size, 8)
  assert.equal(host.entries.size, 7)
  await host.unmount()
})

test('built UI / abort on chat switch, no draft after closing, no secret fallback', async () => {
  const host = mockHost()
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  await fill('公开文字', '可以')
  await fill('隐藏内容', '草稿')
  await waitFor(() => !button('加密发送').disabled)
  host.peer = { scene: 'friend', uin: 23456 }
  await click('加密发送')
  await waitFor(() => body().includes('已停止发送'))
  assert.equal(host.outgoing.length, 0)
  await click('取消')
  await host.showTool()
  await click('写墨笺')
  assert.ok(Array.from(document.querySelectorAll('textarea')).every(node => node.value === ''))
  const request = { peer: { scene: 'group', uin: 9090 }, self: 10001, alphabet: 'compat', cover: '好', note: '测试', locked: true }
  const response = await host.context.rpc.mutate('seal', request)
  assert.match(response.error, /共享口令/)
  host.self = 10003
  assert.match((await host.context.rpc.mutate('seal', request)).error, /账号/)
  await host.unmount()
})

test('sender can suppress unmatched locks, including card and static forwarded details', async () => {
  const host = mockHost()
  const password = 'test-only'
  host.password = password
  host.context.config.useConfig = () => ({ showLockWithoutPassphrase: false })
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  assert.match(body(), /仅口令匹配/)
  await fill('公开文字', '公开')
  await fill('隐藏内容', '正确口令才可读')
  await waitFor(() => !button('加密发送').disabled)
  await click('加密发送')
  await waitFor(() => host.outgoing.length === 1)
  const [message] = host.outgoing
  const row = host.entries.get('row')
  const slot = host.entries.get('message.beside')
  const detail = host.entries.get('segment')
  const lock = () => document.querySelector('[aria-label="打开墨笺"]')
  const hint = () => document.querySelector('[aria-label="此消息包含加密内容"]')
  const notices = []
  globalThis.__CECILIA_SDK__.toast = label => notices.push(label)
  let verified = 0
  const probe = host.handlers.get('canRead')
  host.handlers.set('canRead', async (...args) => {
    const result = await probe(...args)
    assert.equal(typeof result.data, 'boolean')
    verified++
    return result
  })
  assert.ok(row.match(message))
  const bubble = row.render({ message, renderBubble: opts => opts })
  const normal = slot.render(bubble)
  const card = { message: { ...message, segments: [{ type: 'forward', resId: 'bundle', preview: [] }] } }
  host.context.chat.getForwardedMessages = async (id, { signal }) => {
    assert.equal(id, 'bundle')
    assert.ok(!signal.aborted)
    return [{ segments: [{ type: 'text', text: 'plain' }] }, message]
  }
  assert.ok(slot.when(card))
  assert.ok(!slot.when({ ...card, selecting: true }))
  function forwarded(text) {
    const parts = [text.slice(0, 11), text.slice(11)].map(text => ({ type: 'text', text }))
    const item = { ...message, peer: { scene: 'friend', uin: 0 }, sender: { uin: 0 }, segments: parts }
    assert.ok(!detail.match(parts[1], { message }))
    assert.ok(detail.match(parts[1], { message: item }))
    return detail.render({ message: item, renderDefault: () => '公开' })
  }
  const detailView = forwarded(message.segments[0].text)
  host.self = 22222
  for (const view of [normal, slot.render(card), detailView]) {
    for (const candidate of [undefined, 'wrong', password]) {
      host.password = candidate
      const before = verified
      await act(async () => root.render(view))
      assert.ok(!lock() && !hint())
      await waitFor(() => verified > before)
      assert.ok(!body().includes('正确口令才可读'))
      if (candidate !== password) assert.ok(!lock() && !hint())
      else if (view !== normal && view !== detailView) assert.ok(hint() && !lock())
      else {
        await click('打开墨笺')
        await waitFor(() => body().includes('正确口令才可读'))
        await click('收起')
      }
      await act(async () => root.render(null))
    }
  }
  const input = { self: 22222, peer: message.peer, cover: '公开', note: '只有提示', alphabet: 'compat' }
  for (const locked of [false, true]) {
    const { data } = await host.context.rpc.mutate('seal', { ...input, locked })
    host.password = undefined
    await act(async () => root.render(forwarded(data)))
    assert.ok(hint() && !lock())
    await click('此消息包含加密内容')
    assert.equal(notices.pop(), '此消息包含加密内容')
    assert.ok(!document.querySelector('article'))
    host.password = password
  }
  await host.unmount()
})

async function choose(label, file) {
  const input = document.querySelector('input[aria-label="' + label + '"]')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => input.dispatchEvent(new window.Event('change', { bubbles: true })))
}

test('built PNG UI / send to a group, on-demand media, local fallback, preview and save', async () => {
  const host = mockHost()
  host.password = 'only used in test'
  const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  const panes = () => Array.from(document.querySelectorAll('.inkfold-panes > .inkfold-pane'))
  assert.equal(panes().length, 2)
  assert.equal(panes()[0].hasAttribute('data-inactive'), false)
  assert.equal(panes()[0].hasAttribute('inert'), false)
  assert.equal(panes()[1].hasAttribute('data-inactive'), true)
  assert.equal(panes()[1].getAttribute('aria-hidden'), 'true')
  assert.equal(panes()[1].hasAttribute('inert'), true)
  assert.equal(document.querySelectorAll('.inkfold-status').length, 1)
  await fill('公开文字', '草稿保留')
  await click('图片')
  assert.equal(panes()[0].hasAttribute('data-inactive'), true)
  assert.equal(panes()[0].getAttribute('aria-hidden'), 'true')
  assert.equal(panes()[0].hasAttribute('inert'), true)
  assert.equal(panes()[1].hasAttribute('data-inactive'), false)
  assert.equal(panes()[1].hasAttribute('inert'), false)
  assert.equal(document.querySelector('input[aria-label="加密附件"]').accept, '')
  await choose('公开封面（PNG）', new File([cover], 'base.png'))
  await choose('加密附件', new File(['hidden text'], '消息.txt'))
  await click('文字')
  assert.equal(document.querySelector('textarea').value, '草稿保留')
  await click('图片')
  assert.equal(button('图片').getAttribute('aria-selected'), 'true')
  assert.equal(document.querySelectorAll('.inkfold-status').length, 1)
  await click('加密发送')
  await waitFor(() => host.outgoing.length === 1)
  const [message] = host.outgoing
  const [image] = message.segments
  assert.equal(image.format, 'png')
  assert.equal(image.type, 'image')
  assert.ok(!Buffer.from(image.data).includes('hidden text'))
  host.self = 10002
  const menu = host.entries.get('menu.message')
  const item = { type: 'image', fileId: 'one' }
  message.segments = [item]
  let reads = 0
  host.context.media = { read: async (target, options) => {
    assert.deepEqual(target, item)
    assert.equal(options.maxBytes, 30000000)
    if (++reads > 1) throw new Error('simulated host ceiling')
    return { data: image.data }
  } }
  assert.ok(menu.when({ message, image: item }))
  assert.equal(reads, 0)
  const imageId = (await import('node:crypto')).createHash('sha256').update(image.data).digest('hex').slice(0, 16)
  const failed = await host.context.rpc.mutate('readPng', {
    self: 10002, peer: message.peer, sender: 99999, png: Buffer.from(image.data).toString('base64'),
  })
  assert.match(failed.error, /P01/)
  assert.deepEqual(failed.report, { imageId, imageBytes: image.data.length })
  assert.ok(!failed.data && !JSON.stringify(failed).includes('hidden text'))
  await act(async () => menu.onAction({ message, image: item }))
  await waitFor(() => body().includes('hidden text'))
  assert.ok(body().includes(imageId))
  await click('图片解密自检')
  await waitFor(() => body().includes('公开样本自检通过'))
  assert.equal(reads, 1)
  assert.equal(document.querySelector('a').download, '消息.txt')
  await click('收起')
  assert.ok(!body().includes('hidden text'))
  await act(async () => menu.onAction({ message }))
  await waitFor(() => body().includes('手动选择'))
  await choose('选择原图（PNG）', new File([image.data], 'download.png'))
  await waitFor(() => body().includes('hidden text'))
  await click('收起')
  await host.unmount()
})

test('independent group clients / same image, context and sender with distinct credential stores', async () => {
  const a = mockHost()
  const b = mockHost()
  b.self = 10002
  await a.activate()
  await b.activate()
  const peer = { scene: 'group', uin: 99001 }
  const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const pass = 'test-only / café 🌙'
  a.password = pass
  b.password = pass
  const file = { name: '附件.txt', data: Buffer.from('group test').toString('base64') }
  const image = (await a.context.rpc.mutate('packPng', { self: 10001, peer, png: cover, file })).data
  const input = { sender: 10001, peer, png: image.data }
  const fromA = await a.context.rpc.mutate('readPng', { ...input, self: 10001 })
  const fromB = () => b.context.rpc.mutate('readPng', { ...input, self: 10002 })
  assert.deepEqual(await fromB(), fromA)
  assert.equal(fromA.data.data, file.data)
  b.password = pass.normalize('NFD')
  const failed = await fromB()
  assert.match(failed.error, /P01/)
  assert.deepEqual(failed.report, fromA.report)
  b.password = undefined
  assert.deepEqual(await b.context.rpc.mutate('checkPng'), { data: true })
  b.password = pass
  assert.deepEqual(await fromB(), fromA)
  await a.unmount()
  await b.unmount()
})

test('PNG UI / no password fallback, switch-chat guard, media preview and URL cleanup', async () => {
  const host = mockHost()
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  await click('图片')
  assert.match(body(), /填写共享口令/)
  assert.ok(button('加密发送').disabled)
  await click('取消')
  host.password = 'test'
  await click('写墨笺')
  await click('图片')
  const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  await choose('公开封面（PNG）', new File([cover], 'cover.png'))
  await choose('加密附件', new File([cover], 'test.png'))
  host.peer = { scene: 'group', uin: 10000 }
  await click('加密发送')
  await waitFor(() => body().includes('已停止发送'))
  assert.equal(host.outgoing.length, 0)
  await click('取消')
  const peer = { scene: 'group', uin: 9090 }
  const item = { type: 'image', fileId: 'abc' }
  const message = { id: 2, peer, sender: { uin: 10001 }, segments: [item], status: 'sent' }
  for (const [name, tag] of [['test.png', 'img'], ['test.wav', 'audio'], ['movie.WEBM', 'video']]) {
    const bytes = Buffer.alloc(27000, 71)
    const { data } = await host.context.rpc.mutate('packPng', {
      self: 10001, peer, png: cover.toString('base64'), file: { name, data: bytes.toString('base64') },
    })
    host.context.media = { read: async () => ({ data: Buffer.from(data.data, 'base64') }) }
    await act(async () => host.entries.get('menu.message').onAction({ message }))
    await waitFor(() => document.querySelector('a'))
    const url = document.querySelector('a').href
    assert.equal(document.querySelector('a').download, name)
    assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
    if (tag === 'img') {
      assert.equal(document.querySelector('img').src, url)
      await act(async () => document.querySelector('img').dispatchEvent(new window.Event('error')))
    } else {
      assert.equal(!!document.querySelector('canvas'), tag === 'video')
      await click(tag === 'video' ? '预览视频' : '试听音频')
    }
    await waitFor(() => body().includes('无法预览'))
    assert.equal(document.querySelector('a').href, url)
    await click('收起')
    await assert.rejects(fetch(url))
  }
  await host.unmount()
})

test('download remains available for binary, markup, extensionless and empty files', async () => {
  const host = mockHost()
  host.password = 'test'
  await host.activate()
  const peer = { scene: 'group', uin: 9090 }
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const message = { id: 3, peer, sender: { uin: 10001 }, segments: [{ type: 'image', fileId: 'local' }], status: 'sent' }
  for (const [name, bytes] of [
    ['archive.zip', Buffer.from([80, 75, 3, 4, 0, 255])],
    ['README', Buffer.from('A'.repeat(70000))],
    ['empty.dat', Buffer.alloc(0)],
    ['notes.html', Buffer.from('<img src="test">')],
    ['drawing.svg', Buffer.from('<svg><text>hi</text></svg>')],
  ]) {
    const file = { name, data: bytes.toString('base64') }
    const { data } = await host.context.rpc.mutate('packPng', { self: 10001, peer, png, file })
    host.context.media = { read: async () => ({ data: Buffer.from(data.data, 'base64') }) }
    await act(async () => host.entries.get('menu.message').onAction({ message }))
    await waitFor(() => document.querySelector('a'))
    const link = document.querySelector('a')
    assert.equal(link.download, name)
    assert.equal(document.querySelector('article img, article svg, article iframe, article script'), null)
    if (name === 'README') assert.equal(document.querySelector('pre').textContent.length, 65536)
    if (name === 'notes.html') assert.equal(document.querySelector('pre').textContent, bytes.toString())
    const saved = await fetch(link.href)
    assert.equal(saved.headers.get('Content-Type'), 'application/octet-stream')
    assert.deepEqual(Buffer.from(await saved.arrayBuffer()), bytes)
    await click('收起')
    await assert.rejects(fetch(link.href))
  }
  await host.unmount()
})

test('disabling during encryption prevents dispatch even before the host unmounts', async () => {
  const host = mockHost()
  await host.activate()
  await host.showTool()
  await click('写墨笺')
  await fill('公开文字', '早')
  await fill('隐藏内容', '停用测试')
  await waitFor(() => !button('加密发送').disabled)
  let finish
  host.handlers.set('seal', () => new Promise(resolve => { finish = resolve }))
  await click('加密发送')
  host.dispose()
  await act(async () => finish({ data: 'ignored' }))
  assert.equal(host.outgoing.length, 0)
  await host.unmount()
  await act(async () => root.unmount())
  dom.window.close()
})
