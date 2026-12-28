import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const root = new URL('../', import.meta.url)
const output = new URL('src/assets/environments/meadow/', root)
const art = [
  { id: 0, name: 'dry-grass' },
  { id: 1, name: 'soil' },
  { id: 2, name: 'gravel' },
]
const webpPrefix = 'data:image/webp;base64,'
const webpQuality = 0.90

const server = await createServer({
  root: fileURLToPath(root),
  configFile: false,
  appType: 'custom',
  resolve: { alias: { '@': fileURLToPath(new URL('src', root)) } },
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
let browser
try {
  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  if (!origin) throw new Error('The Grass artwork Vite server did not start')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-gpu'] })
  const page = await browser.newPage()
  const workspace = new URL('grass-art', origin).href
  await page.route(workspace, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Grass brush artwork</title>' }))
  await page.goto(workspace)
  for (const item of art) {
    const packed = await page.evaluate(async ({ id, quality }) => {
      const { grassPaintMaterial } = await import('/scripts/grassPaintArt.ts')
      const material = grassPaintMaterial(id)
      return { encoded: material.toDataURL('image/webp', quality), width: material.width, height: material.height }
    }, { id: item.id, quality: webpQuality })
    if (!packed.encoded.startsWith(webpPrefix)) throw new Error('Chromium did not produce WebP artwork')
    const bytes = Buffer.from(packed.encoded.slice(webpPrefix.length), 'base64')
    const target = `${item.name}.webp`
    await writeFile(new URL(target, output), bytes)
    console.log(`${target}: ${packed.width}x${packed.height}, ${bytes.length} bytes`)
  }
} finally {
  await Promise.all([browser?.close(), server.close()])
}

execFileSync('python3', [fileURLToPath(new URL('generate-normal-maps.py', import.meta.url)), '--grass-paint'], { stdio: 'inherit' })
