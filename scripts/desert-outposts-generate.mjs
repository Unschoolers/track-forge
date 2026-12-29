// Run from the repo root with Node 26, Playwright Chromium and ImageMagick.
// Set CHROMIUM_PATH to an already-installed Chromium executable when needed.
import { execFileSync } from 'node:child_process'
import { rename, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const root = new URL('../', import.meta.url)
const target = fileURLToPath(new URL('src/assets/environments/scenery/desert-outposts.webp', root))
const server = await createServer({
  root: fileURLToPath(root),
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})

async function publishAtlas(png) {
  const pending = `${target}.${process.pid}`
  try {
    execFileSync('magick', ['png:-', '-define', 'webp:lossless=true', '-define', 'webp:method=6', `webp:${pending}`],
      { input: Buffer.from(png, 'base64') })
    await rename(pending, target)
  } finally {
    await rm(pending, { force: true })
  }
}

let browser
try {
  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  if (!origin) throw new Error('The desert atlas Vite server did not start')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-gpu'] })
  const page = await browser.newPage()
  const workspace = new URL('desert-outposts-art', origin).href
  await page.route(workspace, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Desert outposts</title>' }))
  await page.goto(workspace)
  const { png, stats } = await page.evaluate(async () => {
    const { renderAtlas } = await import('/scripts/desert-outposts-sheet.mjs')
    return renderAtlas()
  })
  await publishAtlas(png)
  const minimum = Math.min(...stats.map(cell => cell.coverage))
  console.log('Wrote', target, 'with', stats.length, 'cells. Minimum paint coverage:', (minimum * 100).toFixed(2), '%')
} finally {
  await Promise.all([browser?.close(), server.close()])
}
