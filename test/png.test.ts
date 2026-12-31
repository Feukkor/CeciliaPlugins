import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { packPng, unpackPng } from '../src/png.ts'
import { validName, MAX_PNG, packedSize } from '../src/attachment.ts'

function chunk(kind: string, data: Buffer) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(kind, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}
const cover = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.from('00000001000000010806000000', 'hex')),
  chunk('tEXt', Buffer.from('Title\0test')),
  chunk('IDAT', deflateSync(Buffer.from([0, 1, 2, 3, 255]))), chunk('IEND', Buffer.alloc(0)),
])
const scope = { self: 123, peer: { scene: 'friend', uin: 456 } } as const
const dest = { self: 456, peer: { scene: 'friend', uin: 123 }, sender: 123, fileId: 'abc' } as const
const password = 'test-only shared password'
const file = { name: '🌿 测试.txt', data: Buffer.from('私人附件\n hello') }
const input = { ...scope, png: cover, file }

test('PNG exact carrier preservation, private filename, authenticated payload, sender and recipient', async () => {
  const packed = await packPng(input, password)
  const bytes = Buffer.from(packed.data)
  assert.equal(packed.width, 1)
  assert.equal(packed.height, 1)
  assert.equal(bytes.length, packedSize(cover.length, file.data.length, file.name))
  assert.deepEqual(Buffer.concat([bytes.subarray(0, cover.length - 12), bytes.subarray(-12)]), cover)
  assert.equal(bytes.toString('ascii', cover.length - 8, cover.length - 4), 'ifLD')
  assert.ok(!bytes.includes(file.name) && !bytes.includes(file.data))
  assert.notDeepEqual((await packPng(input, password)).data, packed.data)
  for (const who of [dest, { ...scope, sender: scope.self, png: packed.data }]) {
    const opened = await unpackPng(who, packed.data, password)
    assert.equal(opened.name, file.name)
    assert.deepEqual(Buffer.from(opened.data), file.data)
    assert.equal(opened.sha256, createHash('sha256').update(file.data).digest('hex'))
  }
  await assert.rejects(unpackPng(dest, bytes, 'wrong'), /验证失败/)
  await assert.rejects(unpackPng({ ...dest, self: 789 }, bytes, password), /验证失败/)
  await assert.rejects(packPng({ ...input, png: bytes }, password), /已有/)
  for (const type of ['tEXt', 'ifLD']) {
    const changed = Buffer.from(bytes)
    const i = changed.indexOf(type)
    const end = i + 4 + changed.readUInt32BE(i - 4)
    changed[end - 1] ^= 1
    await assert.rejects(unpackPng(dest, changed, password), /校验/)
    changed.writeUInt32BE(crc32(changed.subarray(i, end)), end)
    await assert.rejects(unpackPng(dest, changed, password), /验证失败/)
  }
})

test('PNG boundary conditions and file names', async () => {
  for (const n of ['../a.txt', 'folder\\a.txt', 'nul.txt', 'con', 'a\u202E.png', 'a\u0000.jpg', '..', 'a.', 'a ', 'a:b', 'x'.repeat(256)]) {
    assert.equal(validName(n), false, n)
  }
  await assert.rejects(packPng(input), /共享口令/)
  await assert.rejects(unpackPng(dest, cover, password), /未找到/)
  // The new ifLD chunk must fit in the reader's 100,000-chunk budget.
  const many = Buffer.concat([cover.subarray(0, -12), ...Array(99_996).fill(chunk('teSt', Buffer.alloc(0))), cover.subarray(-12)])
  await assert.rejects(packPng({ ...input, png: many }, password), /数据块过多/)
  for (const png of [Buffer.alloc(0), Buffer.concat([cover, cover]), cover.subarray(0, -1)]) {
    await assert.rejects(packPng({ ...input, png }, password), /PNG/)
  }
  const max = MAX_PNG - packedSize(cover.length, 0, file.name)
  const data = Buffer.alloc(max + 1, 65)
  await assert.rejects(packPng({ ...input, file: { ...file, data } }, password), /30 MB/)
  const packed = await packPng({ ...input, file: { ...file, data: data.subarray(1) } }, password)
  assert.equal(packed.data.length, MAX_PNG)
  assert.ok(data.subarray(1).equals((await unpackPng(dest, packed.data, password)).data))
})

test('arbitrary files including binary, empty and extensionless retain exact name and bytes', async () => {
  for (const name of ['file.zip', '结构.step', '.gitignore', 'README', 'book.pdf', 'empty', 'photo.gif', 'v.mp4']) {
    const data = name === 'empty' ? Buffer.alloc(0) : Buffer.from(Array.from({ length: 256 }, (_, i) => i))
    const packed = await packPng({ ...input, file: { name, data } }, password)
    const opened = await unpackPng(dest, packed.data, password)
    assert.equal(opened.name, name)
    assert.deepEqual(Buffer.from(opened.data), data)
  }
})
