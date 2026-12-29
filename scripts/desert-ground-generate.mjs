import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const root = new URL('../', import.meta.url)
const output = new URL('src/assets/environments/desert/', root)
const materials = ['sandstone', 'oasis', 'terrazzo']
const webpPrefix = 'data:image/webp;base64,'
const quality = 0.91

const server = await createServer({
  root: fileURLToPath(root),
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})

let browser
try {
  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  if (!origin) throw new Error('The Desert artwork Vite server did not start')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-gpu'] })
  const page = await browser.newPage()
  const workspace = new URL('desert-ground', origin).href
  await page.route(workspace, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Desert ground artwork</title>' }))
  await page.goto(workspace)
  for (const material of materials) {
    const packed = await page.evaluate(async ({ material, quality }) => {
      const module = await import(`/scripts/desert-ground-${material}.mjs`)
      const canvas = module[material]()
      return canvas.toDataURL('image/webp', quality)
    }, { material, quality })
    if (!packed.startsWith(webpPrefix)) throw new Error('Chromium did not produce WebP artwork')
    const bytes = Buffer.from(packed.slice(webpPrefix.length), 'base64')
    await writeFile(new URL(`${material}.webp`, output), bytes)
    console.log(`${material}.webp: ${bytes.length} bytes`)
  }
} finally {
  await Promise.all([browser?.close(), server.close()])
}
