import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { visualCacheDirectory, withVisualResources } from '../resource-guard.mjs'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import presets from './devices.json' with { type: 'json' }
import { measureMenu } from './metrics.mjs'
import { devices, report, select } from './report.mjs'

const { values } = parseArgs({ options: {
  screens: { type: 'string' }, devices: { type: 'string' }, out: { type: 'string' }, list: { type: 'boolean' },
} })
const output = resolve(values.out ?? 'qa/results/menus')
const batchSize = 12
const timeout = 15000
const jsonIndent = 2
const imageQuality = 88

async function settle(page, name) {
  await page.locator(`#ui-root[data-preview="${name}"]`).waitFor({ state: 'attached', timeout })
  if (name === 'drift' || name === 'drift-settings') {
    const settings = page.locator('[data-action="drift-settings"]:enabled')
    await settings.waitFor({ state: 'visible', timeout })
    if (name === 'drift-settings') await settings.click({ timeout })
  }
  if (name === 'drift-solo') await page.locator('[data-action="drift-start"]:enabled').waitFor({ timeout })
  if (name === 'drift-drawing') await page.locator('[data-action="drift-edit-track"]:enabled').click({ timeout })
  if (name === 'drift-blank' || name === 'drift-drawing') await page.locator('.drift-board canvas').waitFor({ timeout })
  if (name.startsWith('editor-review')) {
    if (name === 'editor-review-detail') await page.locator('[data-action="review-zoom"]').click({ timeout })
    await page.locator('.review-preview[data-ready="true"] canvas').waitFor({ state: 'visible', timeout })
  }
  await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    await frame()
    await document.fonts.ready
    const visible = [...document.images].filter(image => image.src && image.getClientRects().length)
    await Promise.all(visible.map(image => image.decode()))
    await frame()
  })
}

async function captureScreen(page, name, device, url, index) {
  // Release decoded artwork, optical maps and module-level caches in long sweeps.
  if (index && index % batchSize === 0) await page.goto(`${url}&batch=${index}#${name}`)
  else await page.evaluate(id => { location.hash = id }, name)
  await settle(page, name)
  const metrics = await page.evaluate(measureMenu)
  const file = `${name}--${device}.jpg`
  await page.screenshot({ path: join(output, file), type: 'jpeg', quality: imageQuality, animations: 'disabled' })
  return { name, device, file, ...metrics }
}

async function capture(browser, url, device) {
  const page = await browser.newPage({
    viewport: devices[device], hasTouch: device !== 'desktop', reducedMotion: 'reduce', timezoneId: 'America/Toronto',
  })
  const errors = []
  page.on('pageerror', error => { console.error(device, error.message); errors.push(error.message) })
  try {
    await page.goto(url)
    const names = await page.locator('#ui-root[data-menus]').getAttribute('data-menus', { timeout })
    const screens = select(names.split(','), values.screens)
    if (values.list) return screens
    const rows = []
    for (const name of screens) {
      rows.push(await captureScreen(page, name, device, url, rows.length))
      if (errors.length) throw new Error(`${device} / ${name}: ${errors.join('\n')}`)
    }
    return rows
  } finally {
    await page.close()
  }
}

async function run(browser, url) {
  if (values.list) {
    console.log((await capture(browser, url, 'phone')).join('\n'))
    return
  }
  const ids = values.devices === undefined ? Object.keys(presets) : select(Object.keys(devices), values.devices)
  await mkdir(output, { recursive: true })
  const columns = []
  for (const id of ids) {
    const rows = await capture(browser, url, id)
    columns.push(rows)
    console.log(`${id} · ${rows.length} screens`)
  }
  const rows = columns.flat()
  await writeFile(join(output, 'metrics.json'), JSON.stringify(rows, null, jsonIndent))
  await writeFile(join(output, 'index.html'), report(columns))
  console.log(`${rows.length} previews · ${rows.filter(row => row.clipped.length).length} clipping warnings · ${join(output, 'index.html')}`)
}

async function captureMenus() {
  const started = performance.now()
  const server = await createServer({
    cacheDir: visualCacheDirectory(process.cwd()),
    logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  })
  let browser
  try {
    await server.listen()
    const url = new URL('/qa/visual/menus/?single', server.resolvedUrls.local[0]).href
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE })
    await run(browser, url)
    console.log(`${Math.round(performance.now() - started)} ms`)
  } finally {
    await browser?.close()
    await server.close()
  }
}

await withVisualResources(output, captureMenus)
