import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'

test('watch builds both entries, CSS and manifest, surviving an invalid edit', async t => {
  const prefix = resolve('.watch-test-')
  const cwd = await mkdtemp(prefix)
  const file = name => join(cwd, name)
  const read = name => readFile(file(name), 'utf8')
  const write = (name, data) => writeFile(file(name), data)
  for (const name of ['src', 'icon.svg', 'manifest.json', 'package.json', 'tsconfig.json', 'tsdown.config.ts', 'vite.config.ts']) {
    await cp(name, file(name), { recursive: true })
  }
  const child = spawn(process.execPath, [resolve('scripts/dev.mjs')], { cwd, windowsHide: true })
  const ended = once(child, 'exit')
  t.after(async () => {
    child.kill()
    await ended
    assert.ok(cwd.startsWith(prefix) && cwd.length === prefix.length + 6)
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', data => { log += data })
  }
  async function waitFor(marker) {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (log.includes(marker)) {
        log = ''
        return
      }
      if (child.exitCode !== null) break
      await sleep(50)
    }
    assert.fail('Missing ' + marker + '\n' + log)
  }
  const ready = '[inkfold] ready'
  await waitFor(ready)
  assert.deepEqual((await readdir(file('dist'))).sort(), ['icon.svg', 'main.mjs', 'manifest.json', 'renderer.mjs', 'styles.css'])
  const icon = (await read('icon.svg')).replace('width="24"', 'width="22"')
  await write('icon.svg', icon)
  await waitFor(ready)
  assert.equal(await read('dist/icon.svg'), icon)
  const original = await read('dist/main.mjs')
  const main = await read('src/main.ts')
  await write('src/main.ts', main + '\nexport const invalid = ;')
  await waitFor('[inkfold] 构建失败')
  assert.equal(await read('dist/main.mjs'), original)
  await write('src/main.ts', main + '\nexport const probe = "main-probe"')
  await waitFor(ready)
  assert.match(await read('dist/main.mjs'), /main-probe/)
  await write('src/renderer.tsx', (await read('src/renderer.tsx')).replaceAll('写墨笺', 'ui-probe'))
  await waitFor(ready)
  assert.match(await read('dist/renderer.mjs'), /ui-probe/)
  await write('src/styles.css', (await read('src/styles.css')) + '\n.inkfold-probe { display: flex }')
  await waitFor(ready)
  assert.match(await read('dist/styles.css'), /inkfold-probe/)
  const manifest = JSON.parse(await read('manifest.json'))
  const nextVersion = manifest.version === '9.0.0' ? '9.0.1' : '9.0.0'
  await write('manifest.json', JSON.stringify({ ...manifest, version: nextVersion }))
  await waitFor(ready)
  assert.equal(JSON.parse(await read('dist/manifest.json')).version, nextVersion)
  assert.ok(!(await readdir(cwd)).some(path => path.endsWith('.zip')))
})
