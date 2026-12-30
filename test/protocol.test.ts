import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatMessage, Peer } from '@acidify/cecilia-plugin-sdk/model'
import { canRead, measure, openNote, seal } from '../src/codec.ts'
import { clean, encodeFrame, HIDE_LOCK, MAX_BYTES, parseFrame, VERSION, type SealRequest } from '../src/wire.ts'
import { project } from '../src/bubble.ts'

const sender = 10001
const self = 10002
const group: Peer = { scene: 'group', uin: 88888 }
const input: SealRequest = {
  cover: '到啦，晚点见！👩‍💻❤️',
  note: '明天十点见',
  alphabet: 'compact', peer: group, self: sender, locked: false,
}
const received = { peer: group, self, sender }
const friend = (uin: number): Peer => ({ scene: 'friend', uin })
function row(text: string): ChatMessage {
  return { id: 9, seq: 1, time: 1, peer: group, outgoing: false, sender: { uin: sender, name: '甲' },
    anchorSeq: null, status: 'sent', segments: [{ type: 'text', text }], recalledBy: null, reactions: [] }
}

for (const alphabet of ['compact', 'compat'] as const) {
  test(alphabet + ' / byte mapping / all 256 values', () => {
    const bytes = Uint8Array.from([VERSION | (alphabet === 'compat' ? 8 : 0), ...Array.from({ length: 256 }, (_, i) => i)])
    const text = '纸' + encodeFrame(bytes, alphabet)
    if (alphabet === 'compact') assert.deepEqual(parseFrame(text)?.frame, bytes)
    else {
      // Two shorter packets stay within the byte budget of compatibility mode.
      for (const part of [bytes.slice(1,129), bytes.slice(129)]) {
        const packet = Uint8Array.from([bytes[0], ...part])
        assert.deepEqual(parseFrame('纸' + encodeFrame(packet, alphabet))?.frame, packet)
      }
    }
    assert.equal(clean(text), '纸')
  })

  test(alphabet + ' / group round trip, size, exact Unicode, randomized encryption', async () => {
    for (const note of ['Hi', input.note, '《夜》🌙\n👨‍👩‍👧‍👦\u0000é', '\ufeffHello', '短笺'.repeat(300), 'abc'.repeat(100)]) {
      const draft = { ...input, alphabet, note }
      const encoded = await seal(draft)
      assert.notEqual(encoded, await seal(draft))
      assert.equal(clean(encoded), draft.cover)
      assert.ok(!encoded.includes(note))
      assert.equal(Array.from(encoded).length, measure(draft).symbols)
      assert.ok(Buffer.byteLength(encoded) <= measure(draft).bytes)
      assert.ok(measure(draft).fits)
      assert.deepEqual(await openNote({ ...received, text: encoded }), { locked: false, note })
      assert.equal((await openNote({ ...received, text: encoded, self: sender })).note, note)
      assert.equal(clean('甲' + encoded + '\n乙' + encoded), '甲' + draft.cover + '\n乙' + draft.cover)
      assert.equal(clean(Array.from(encoded).slice(0, -1).join('')), draft.cover)
    }
  })
}

test('private chat binds both accounts, direction and scene, including self-chat', async () => {
  const text = await seal({ ...input, peer: friend(self) })
  assert.equal((await openNote({ ...received, text, peer: friend(sender) })).note, input.note)
  assert.equal((await openNote({ self: sender, sender, text, peer: friend(self) })).note, input.note)
  await assert.rejects(openNote({ self, sender: self, peer: friend(sender), text }))
  await assert.rejects(openNote({ self: 99999, sender, peer: friend(sender), text }))
  await assert.rejects(openNote({ self, sender, peer: group, text }))
  const own = await seal({ ...input, peer: friend(sender) })
  assert.equal((await openNote({ self: sender, sender, text: own, peer: friend(sender) })).note, input.note)
})

test('copied cover, changed sender, group, cover, suffix, packet and truncation all fail', async () => {
  const text = await seal(input)
  await assert.rejects(openNote({ ...received, text, sender: 12345 }))
  await assert.rejects(openNote({ ...received, text, peer: { ...group, uin: 12345 } }))
  const { frame } = parseFrame(text)!
  const broken = [clean(text), text.slice(0, -1), text + 'x', text + text, text.replace('到', '走')]
  for (const index of [0, 1, 13, frame.length - 1]) {
    const changed = frame.slice()
    changed[index] ^= 1
    broken.push(input.cover + encodeFrame(changed, 'compact'))
  }
  for (const invalid of broken) await assert.rejects(openNote({ ...received, text: invalid }))
})

test('password mode, absent / wrong password and downgrade protection', async () => {
  const password = '本地测试口令 / A long phrase for tests only'
  const draft = { ...input, locked: true }
  await assert.rejects(seal(draft))
  const text = await seal(draft, password)
  assert.deepEqual(await openNote({ ...received, text }, password), { locked: true, note: draft.note })
  await assert.rejects(openNote({ ...received, text }), /共享口令/)
  await assert.rejects(openNote({ ...received, text }, 'wrong'), /验证失败/)
  const { frame } = parseFrame(text)!
  frame[0] ^= 4
  await assert.rejects(openNote({ ...received, text: draft.cover + encodeFrame(frame, 'compact') }, password))
  assert.equal((await openNote({ ...received, text: await seal(input) }, password)).locked, false)
})

test('v1 password messages from 1.0.1 remain bound to the original chat', async () => {
  const bytes = Buffer.from('FaTl+slBEEha3n6b8hoD795J/mR8r4YqoArhBv6SKWP4KRq+RkWX', 'base64')
  const text = '旧笺' + encodeFrame(bytes, 'compact')
  assert.equal((await openNote({ ...received, text }, 'test-only')).note, '保留原会话')
  await assert.rejects(openNote({ self, text, forwarded: true }, 'test-only'), /原会话/)
  await assert.rejects(openNote({ self, text: await seal(input), forwarded: true }), /原会话/)
})

for (const alphabet of ['compat', 'compact'] as const) {
  test(alphabet + ' / shared passphrase and sender visibility in merged forwards', async () => {
    const draft = { ...input, alphabet, note: '转发'.repeat(50), locked: true, hideLock: true }
    const password = 'test-only'
    const text = await seal(draft, password)
    assert.equal(Array.from(text).length, measure(draft).symbols)
    const parsed = parseFrame(text)!
    assert.ok(parsed.portable && parsed.hideLock && parsed.locked)
    const forward = { self: 456789, forwarded: true, text } as const
    assert.equal(await canRead(forward), false)
    assert.equal(await canRead(forward, 'wrong'), false)
    assert.equal(await canRead(forward, password), true)
    assert.equal((await openNote(forward, password)).note, draft.note)
    await assert.rejects(openNote({ ...forward, text: '改' + text }, password))
    await assert.rejects(openNote({ ...received, text, sender: 22222 }, password))
    await assert.rejects(openNote({ ...received, text, peer: { ...group, uin: 55555 } }, password))
    parsed.frame[0] ^= HIDE_LOCK
    await assert.rejects(openNote({ ...forward, text: draft.cover + encodeFrame(parsed.frame, alphabet) }, password))
    assert.equal(parseFrame(await seal({ ...input, hideLock: true }))?.hideLock, false)
  })
}

test('validates visible cover, upper limits, nested payload and malformed values', async () => {
  for (const cover of [' ', '\u200b\u2060\ufe0f', '\ud83d', 'A'.repeat(MAX_BYTES), await seal(input)]) {
    await assert.rejects(seal({ ...input, cover }))
  }
  await assert.rejects(seal({ ...input, self: 0 }))
  await assert.rejects(seal({ ...input, peer: { scene: 'dataline', uin: 123 } }))
  for (const note of ['  ', 'π'.repeat(2049), '\ud83d']) await assert.rejects(seal({ ...input, note }))
  const boundary = { ...input, note: 'X'.repeat(4096) }
  const encoded = await seal(boundary)
  assert.equal((await openNote({ ...received, text: encoded })).note.length, 4096)
  assert.ok(measure(boundary).symbols < 100)
  assert.equal(parseFrame('可见' + '\u200b'.repeat(100000)), undefined)
})

test('normal and recalled rows stay native, a split message has clean display segments only', async () => {
  const text = await seal(input)
  const message = row(text)
  const cut = input.cover.length + 9
  message.segments = [{ type: 'text', text: text.slice(0, cut) }, { type: 'text', text: text.slice(cut) }]
  const view = project(message)!
  assert.deepEqual(view.display.segments, [{ type: 'text', text: input.cover }])
  assert.equal(view.text, text)
  assert.equal(message.segments.length, 2)
  assert.equal(project({ ...message, status: 'recalled' }), undefined)
  for (const s of ['A\u2060B', '👩‍💻️', 'سلام‌علیکم', '\u200b\u200c\u200d', '️❤︎', '普通文字\n𠮷']) {
    assert.equal(project(row(s)), undefined)
    assert.equal(clean(s), s)
  }
})

test('line ending normalization and mixed-segment copy', async () => {
  const text = await seal({ ...input, cover: '早安\n再见' })
  assert.equal((await openNote({ ...received, text: text.replace('\n', '\r\n') })).note, input.note)
  const mixed = row(text)
  mixed.segments.push({ type: 'mention', uin: sender, name: '甲' })
  const view = project(mixed)!
  assert.equal(view.text, undefined)
  assert.deepEqual(view.display.segments, [{ type: 'text', text: '早安\n再见' }, mixed.segments[1]])
})
