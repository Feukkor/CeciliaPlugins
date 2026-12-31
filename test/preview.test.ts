import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewFor, TEXT_LIMIT } from '../src/preview-kind.ts'

test('media formats have safe native previews, even with mixed-case names', () => {
  for (const [kind, names] of Object.entries({
    image: ['PNG', 'jpg', 'jpeg', 'webp', 'gif', 'Avif', 'bmp'],
    audio: ['mp3', 'ogg', 'wav', 'opus', 'm4a', 'flac'],
    video: ['mp4', 'WebM', 'mov', 'm4v', 'mkv'],
  })) {
    for (const ext of names) assert.equal(previewFor('file.' + ext, Buffer.of(42)).kind, kind)
  }
})

test('text detection handles BOM, mixed script, truncation, extensionless and binary content', () => {
  const text = '墨笺\n🌿\tHello'
  for (const name of ['README', 'code.ts', 'file.json', 'a.csv', 'a.html', 'a.svg', '.env']) {
    assert.deepEqual(previewFor(name, Buffer.from(text)), { kind: 'text', text, truncated: false })
  }
  assert.equal(previewFor('doc', Buffer.from('\ufeff' + text, 'utf16le')).text, text)
  const prefix = 'A'.repeat(TEXT_LIMIT - 1)
  assert.deepEqual(previewFor('note.md', Buffer.from(prefix + '🌿')), { kind: 'text', text: prefix, truncated: true })
  for (const b of [Buffer.of(0, 1), Buffer.of(0xff, 0x01), Buffer.of(0x7f), Buffer.of(0x1b, 0x42)]) {
    assert.equal(previewFor('file.txt', b).kind, 'binary')
  }
  assert.equal(previewFor('empty', new Uint8Array()).kind, 'empty')
})
