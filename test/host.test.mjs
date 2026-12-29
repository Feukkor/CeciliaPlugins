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
  Chip: wrapper, Stack: wrapper, Spinner: () => h('span', null, '…'),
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
globalThis.__CECILIA_SDK__ = { React, h, jsxRuntime, ui, version: 1 }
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
      registerInlineRule: value => register('inline', value),
      onBeforeSend: value => register('before', value),
    },
    slots: { register },
    config: { useConfig: () => ({ alphabet: 'compact' }) },
    account: {
      getSelf: () => ({ uin: self }),
      useAccount: () => ({ self: { uin: self }, online: true }),
    },
    rpc: { mutate: async (method, payload) => handlers.get(method)(payload, new AbortController().signal) },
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
  await fill('公开文字', cover)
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
  assert.equal(host.handlers.size, 4)
  assert.equal(host.entries.size, 5)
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
