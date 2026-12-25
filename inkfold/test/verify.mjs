import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { validatePluginManifest } from '@acidify/cecilia-plugin-sdk/vite'

const manifest = validatePluginManifest(JSON.parse(readFileSync('manifest.json', 'utf8')))
const archive = manifest.id + '-' + manifest.version + '.zip'
const bytes = readFileSync(archive)
const entries = unzipSync(bytes)
const names = ['manifest.json', manifest.main, manifest.renderer, manifest.styles]
assert.deepEqual(Object.keys(entries).sort(), names.sort())
for (const name of names) {
  assert.ok(entries[name].length)
  assert.deepEqual(Buffer.from(entries[name]), readFileSync('dist/' + name))
}
assert.deepEqual(Buffer.from(entries['manifest.json']), readFileSync('manifest.json'))
const renderer = Buffer.from(entries[manifest.renderer]).toString()
assert.match(renderer, /globalThis\.__CECILIA_SDK__/)
assert.doesNotMatch(renderer, /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'](?:react|@tanstack|@acidify|node:)/)
assert.doesNotMatch(Buffer.from(entries[manifest.main]).toString(), /from\s*["'](?!node:)/)
console.log(archive, bytes.length, 'bytes', names.join(', '))
console.log('SHA256', createHash('sha256').update(bytes).digest('hex'))
