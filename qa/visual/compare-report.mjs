import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const VIEWS = ['race', 'editor']
const SHORT_SHA = 8

async function loadScene(dir) {
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'))
  if (report.schemaVersion !== 1 || report.errors?.length !== 0 || !report.scenario?.trackFingerprint) {
    throw new Error(`Expected a successful scene capture in ${dir}`)
  }
  return report
}

function matchScenes(before, after) {
  for (const field of ['scenario', 'browserVersion', 'captures']) {
    if (!isDeepStrictEqual(before[field], after[field])) throw new Error(`Incompatible ${field}. Check track, lighting, viewport, browser, camera and starting grid.`)
  }
  const views = VIEWS.filter(view => before.captures[view])
  if (!views.length) throw new Error('No comparable images')
  return views
}

function metrics(statistics) {
  if (!statistics) return null
  const { performance, webgl } = statistics
  if (performance.status !== 'complete' || !performance.sampleCount || !webgl.frames) throw new Error('Incomplete performance capture')
  return {
    cpu: performance.cpuFrameMs.p50, render: performance.renderSubmissionMs.p50,
    draws: webgl.drawCalls / webgl.frames, uploads: webgl.textureUploads, frames: webgl.frames, renderer: webgl.renderer,
  }
}

async function snapshot(dir, report, views) {
  const images = {}
  for (const view of views) {
    const file = `${view}.png`
    if (report.captures[view].file !== file) throw new Error(`Unexpected filename for ${view}`)
    images[view] = await readFile(join(dir, file), 'base64')
  }
  const label = report.revision.commit.slice(0, SHORT_SHA) + (report.revision.dirty ? ' + edits' : '')
  return { images, label, metrics: metrics(report.statistics) }
}

export async function writeComparison(beforeDir, afterDir, destination) {
  const [before, after, html] = await Promise.all([
    loadScene(beforeDir), loadScene(afterDir), readFile(new URL('compare.html', import.meta.url), 'utf8'),
  ])
  const views = matchScenes(before, after)
  const data = {
    scenario: before.scenario, views,
    before: await snapshot(beforeDir, before, views),
    after: await snapshot(afterDir, after, views),
  }
  // Keep arbitrary track titles inside the JSON element. Use textContent in the viewer.
  const json = JSON.stringify(data).replaceAll('<', '\\u003c')
  await writeFile(destination, html.replace('"__SCENES__"', () => json), { flag: 'wx' })
}
