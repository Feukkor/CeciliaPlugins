import { watch } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build as buildMain } from 'tsdown'
import { build as buildRenderer } from 'vite'
import { validatePluginManifest } from '@acidify/cecilia-plugin-sdk/vite'

// Keep partial builds away from Cecilia's directory watcher.
const stage = '.dev-build'
const target = 'dist'
const inputs = new Set(['manifest.json', 'icon.svg', 'tsdown.config.ts', 'vite.config.ts', 'tsconfig.json'])

async function rebuild() {
  await buildMain({ outDir: stage, logLevel: 'error' })
  await buildRenderer({
    mode: 'development', logLevel: 'error',
    build: { outDir: stage, emptyOutDir: false },
  })
  const manifest = validatePluginManifest(JSON.parse(await readFile(stage + '/manifest.json', 'utf8')))
  const files = [manifest.main, manifest.renderer, manifest.styles, 'icon.svg', 'manifest.json']
  const changed = []
  await mkdir(target, { recursive: true })
  for (const name of files) {
    const data = await readFile(stage + '/' + name)
    const old = await readFile(target + '/' + name).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (old?.equals(data)) continue
    const temp = stage + '/' + name + '.ready'
    await writeFile(temp, data)
    changed.push({ name, temp })
  }
  for (const { name, temp } of changed) await rename(temp, target + '/' + name)
  console.log('[inkfold] ready', resolve(target), changed.map(file => file.name).join(' ') || '无变化')
}

let timer
let running = false
let pending = false
async function run() {
  if (running) {
    pending = true
    return
  }
  running = true
  do {
    pending = false
    try {
      await rebuild()
    } catch (error) {
      console.error('[inkfold] 构建失败，等待下次保存', error.message)
    }
  } while (pending)
  running = false
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(run, 120)
}

watch('src', { recursive: true }, schedule)
watch('.', (_, name) => {
  if (!name || inputs.has(name)) schedule()
})
console.log('[inkfold] 正在监听源码与清单，按 Ctrl+C 停止')
await run()
