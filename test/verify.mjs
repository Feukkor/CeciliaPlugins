import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { valid } from 'semver'
import { validatePluginManifest } from '@acidify/cecilia-plugin-sdk/vite'

const manifest = validatePluginManifest(JSON.parse(readFileSync('manifest.json', 'utf8')))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(valid(manifest.version), manifest.version, 'Use a SemVer version without a tag prefix or build suffix')
assert.equal(pkg.version, manifest.version, 'package.json and manifest.json versions differ')
assert.equal(pkg.name, 'cecilia-' + manifest.id)
assert.equal(manifest.update?.provider, 'github-release')
assert.equal(pkg.repository, 'github:' + manifest.update.repo)
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, 'v' + manifest.version, 'Release tag and manifest version differ')
  assert.equal(process.env.GITHUB_REPOSITORY, manifest.update.repo, 'Unexpected GitHub release repository')
}
const archive = manifest.id + '-' + manifest.version + '.zip'
const bytes = readFileSync(archive)
const entries = unzipSync(bytes)
const names = ['manifest.json', 'icon.svg', manifest.main, manifest.renderer, manifest.styles]
assert.deepEqual(Object.keys(entries).sort(), names.sort())
for (const name of names) {
  assert.ok(entries[name].length)
  assert.deepEqual(Buffer.from(entries[name]), readFileSync('dist/' + name))
}
assert.deepEqual(Buffer.from(entries['manifest.json']), readFileSync('manifest.json'))
assert.deepEqual(Buffer.from(entries['icon.svg']), readFileSync('icon.svg'))
const renderer = Buffer.from(entries[manifest.renderer]).toString()
assert.match(renderer, /globalThis\.__CECILIA_SDK__/)
assert.doesNotMatch(renderer, /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'](?:react|@tanstack|@acidify|node:)/)
assert.doesNotMatch(Buffer.from(entries[manifest.main]).toString(), /from\s*["'](?!node:)/)
console.log(archive, bytes.length, 'bytes', names.join(', '))
console.log('SHA256', createHash('sha256').update(bytes).digest('hex'))
