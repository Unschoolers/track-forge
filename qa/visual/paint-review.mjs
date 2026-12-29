import { withVisualResources } from './resource-guard.mjs'
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { startLocalServer } from '../scene-check/run.mjs'
import { runPaintAudit } from './run-paint-audit.mjs'
import { paintGallery } from './paint-gallery.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const INDENT = 2
const HELP = 'Usage: node qa/visual/paint-review.mjs [--track path.trackforge]... [--out new-directory]'

async function capture(url) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE })
  try {
    const page = await browser.newPage()
    const assets = []
    await page.exposeFunction('collectPaintSheet', asset => { assets.push(asset) })
    const report = await runPaintAudit(page, new URL('/qa/visual/paint-audit.html', url).href)
    if (assets.length !== report.counts.sources) throw new Error('Incomplete paint gallery')
    return { ...report, assets }
  } finally {
    await browser.close()
  }
}

export function verifyReferences(assets, references) {
  const features = new Map(assets.map(asset => [asset.feature, asset]))
  for (const reference of references) {
    for (const { feature, variant, finish } of reference.finishes) {
      const cell = features.get(feature)?.cells[variant]
      if (!cell?.finishes[finish]) throw new Error(`Missing artwork for ${feature} #${variant} finish ${finish}`)
    }
  }
}

async function review(tracks, output) {
  const local = await startLocalServer(ROOT)
  try {
    const { inventoryIssues, staleBakes } = await local.server.ssrLoadModule('/qa/visual/paintInventory.ts')
    const issues = inventoryIssues()
    if (issues.length) throw new Error(issues.join('\n'))
    const { paintReference } = await local.server.ssrLoadModule('/qa/visual/paintReference.ts')
    const references = []
    for (const path of tracks) references.push(await paintReference(await readFile(path, 'utf8')))
    const report = await capture(local.url)
    report.issues.push(...staleBakes())
    verifyReferences(report.assets, references)
    const html = paintGallery(report, references)
    const metadata = JSON.stringify({ ...report, references }, (key, value) =>
      key === 'artwork' || key === 'sample' ? undefined : value, INDENT)
    await mkdir(dirname(output), { recursive: true })
    await mkdir(output)
    await writeFile(join(output, 'index.html'), html, { flag: 'wx' })
    await writeFile(join(output, 'paint.json'), `${metadata}\n`, { flag: 'wx' })
    console.log(join(output, 'index.html'), report.counts)
    if (report.issues.length) throw new Error(report.issues.join('\n'))
  } finally {
    await local.server.close()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    track: { type: 'string', multiple: true }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) console.log(HELP)
  else {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      const output = resolve(values.out ?? join(ROOT, 'qa/results/paint-review', timestamp))
      await withVisualResources(output, () => review(values.track ?? [], output))
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
