import { access, copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const SCENARIO_KEYS = ['trackFingerprint', 'lighting', 'weather', 'quality', 'seed', 'seconds', 'progress']
const METRICS = [
  ['CPU frame', 'cpuFrameMs'], ['Frame interval', 'frameIntervalMs'], ['Race update', 'raceUpdateMs'],
  ['Simulation', 'simulationMs'], ['Render submission', 'renderSubmissionMs'],
]
const MS_PER_SECOND = 1000
const NUMBER_PRECISION = 2
const JSON_INDENT = 2
const PERCENTILES = ['p50', 'p95', 'p99']
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const FRAME_FILENAME = /^frame-\d+\.(?:jpg|png)$/i
const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g, character => ENTITIES[character])
const number = value => Number.isFinite(value) ? value.toFixed(NUMBER_PRECISION) : '—'
const grid = value => Array.isArray(value) ? value.join(', ') : '—'

function mismatchReasons(current, baseline) {
  const reasons = SCENARIO_KEYS.filter(key => (current.scenario[key] ?? null) !== (baseline.scenario[key] ?? null))
  if (!current.scenario.trackFingerprint || !baseline.scenario.trackFingerprint) reasons.push('missing track fingerprint')
  const currentViewport = current.scenario.viewport
  const baselineViewport = baseline.scenario.viewport
  if (currentViewport.width !== baselineViewport.width || currentViewport.height !== baselineViewport.height) reasons.push('viewport')
  if (grid(current.result.grid) !== grid(baseline.result.grid)) reasons.push('starting grid')
  if (current.schemaVersion !== baseline.schemaVersion) reasons.push('report version')
  for (const field of ['software', 'captureFrames', 'browserVersion']) {
    if (current[field] !== baseline[field]) reasons.push(field)
  }
  return reasons
}

function completePerformance(report) {
  return report?.performance?.status === 'complete' && report.performance.sampleCount > 0
}

function valueCell(current, baseline, showBaseline, compare) {
  const currentValue = number(current)
  if (!showBaseline) return `<td>${currentValue}</td>`
  const baselineValue = number(baseline)
  if (!compare || !Number.isFinite(current) || !Number.isFinite(baseline)) return `<td>${currentValue} / ${baselineValue}</td>`
  const delta = current - baseline
  return `<td>${currentValue} / ${baselineValue}<small>Δ ${delta > 0 ? '+' : ''}${number(delta)} ms</small></td>`
}

function performanceTable(current, baseline, compare) {
  const rows = METRICS.map(([label, key]) => {
    const cells = PERCENTILES.map(percentile => valueCell(
      current.performance?.[key]?.[percentile], baseline?.performance?.[key]?.[percentile], Boolean(baseline), compare,
    )).join('')
    return `<tr><th scope="row">${label}</th>${cells}</tr>`
  }).join('')
  return `<table><caption>${baseline ? 'Candidate / baseline, milliseconds' : 'Milliseconds'}</caption>
    <thead><tr><th scope="col">Stage</th>${PERCENTILES.map(p => `<th scope="col">${p}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`
}

function captureDetails(report) {
  return [
    ['Source', report.revision ? `${report.revision.commit}${report.revision.dirty ? ' (local changes)' : ''}` : 'External dev server / unknown revision'],
    ['Browser / capture', `${report.browserVersion ?? 'unknown'} / ${report.captureFrames ?? 'unknown'} frames retained${report.software ? ' (forced software)' : ''}`],
  ]
}

function details(report) {
  const { scenario, result, performance } = report
  const items = [
    ['Track', scenario.track], ['Lighting / weather', `${scenario.lighting} / ${scenario.weather}`], ['Quality / seed', `${scenario.quality} / ${scenario.seed}`],
    ...captureDetails(report),
    ['Viewport', `${scenario.viewport.width} × ${scenario.viewport.height}`], ['Elapsed', `${number(result.elapsed)} s`],
    ['Path index', result.pathIndex], ['Player position (world)', `${number(result.x)}, ${number(result.y)}`], ['Race position / lap', `${result.position} / ${result.lap ?? '—'}`],
    ['Starting grid', grid(result.grid)], ['Target reached', result.targetReached ? 'Yes' : 'No'],
    ['Driving samples', result.runningSamples], ['Street / steer / brake', `${result.streetSamples} / ${result.steerSamples} / ${result.brakeSamples}`],
    ['Performance sample', `${performance?.status ?? 'unavailable'} (${performance?.sampleCount ?? 0} frames)`],
    ['Sample duration', `${number(performance?.sampleDurationMs)} ms`], ['Start to countdown', `${number(performance?.startToCountdownMs)} ms`],
  ]
  return `<dl>${items.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`
}

function errorList(report) {
  return report.errors?.length ? `<p>Errors</p><ul>${report.errors.map(error => `<li>${escapeHtml(error)}</li>`).join('')}</ul>` : ''
}

function capturePanel(label, filename, report) {
  return `<article><h2>${label}</h2><a href="${filename}"><img src="${filename}" alt="${label} gameplay frame"></a>${details(report)}${errorList(report)}</article>`
}

function framePanel(frames) {
  const valid = frames.filter(frame => FRAME_FILENAME.test(frame.filename) && Number.isFinite(frame.timestamp))
  if (!valid.length) return ''
  const first = valid[0].timestamp
  const tiles = valid.map(frame => {
    const filename = escapeHtml(frame.filename)
    return `<figure><a href="${filename}"><img loading="lazy" src="${filename}" alt="Gameplay frame"></a><figcaption>+${number(frame.timestamp - first)} s · ${escapeHtml(frame.filename)}</figcaption></figure>`
  }).join('')
  return `<section><h2>Recent captured frames</h2><p>Chronological capture timestamps relative to the first frame; irregular gaps are expected.</p><div class="frames">${tiles}</div></section>`
}

function comparisonNote(baseline, reasons, compare) {
  if (!baseline) return '<p>Single capture. Provide a previous report directory for side-by-side review.</p>'
  if (reasons.length) return `<p class="warning">Not comparable: ${escapeHtml(reasons.join(', '))}. Visual comparison only; metric deltas withheld.</p>`
  if (!compare) return '<p class="warning">Settings match, but performance sampling is incomplete. Metric deltas withheld.</p>'
  return '<p>Track fingerprint, capture settings and starting grid match. Small differences in actual path position and race timing can still occur.</p>'
}

const REPORT_HEAD = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wheeligans race review</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#14171c;color:#eee;font:15px/1.5 system-ui,sans-serif}
main{max-width:1600px;margin:auto;padding:24px}
h1,h2{line-height:1.2}h1{margin-top:0;font-size:26px}h2{font-size:19px}
p,caption,dt,small,figcaption{color:#b9c0cb}a{color:#ffb456}section{margin:24px 0}
.captures{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:20px}
.captures article{background:#20252d;padding:14px;border-radius:10px;min-width:0}
.captures img,.frames img{width:100%;height:auto;display:block;border-radius:5px}
.batch img{max-height:420px;object-fit:contain}.batch article{overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:minmax(110px,1fr) minmax(120px,1fr);gap:6px 12px}dd{margin:0;overflow-wrap:anywhere}
.frames{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}figure{margin:0}
.warning{color:#ffb456;font-weight:600}.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;background:#20252d;border-radius:8px}
th,td{padding:8px 12px;text-align:right;border-bottom:1px solid #363b44}th:first-child{text-align:left}
small{display:block;font-size:12px}caption{text-align:left;padding:8px 0}figcaption{font-size:12px;padding-top:4px}
</style></head><body><main>
`

function batchCard(item) {
  const id = escapeHtml(item.id)
  const title = `<h2>${id} · ${number(item.elapsedMs / MS_PER_SECOND)} s</h2>`
  if (!item.ok) return `<article>${title}<p class="warning">${escapeHtml(item.error)}</p><a href="${id}/failure.txt">Failure details</a></article>`
  return `<article>${title}<a href="${id}/index.html"><img loading="lazy" src="${id}/final.png" alt="${id} gameplay frame">Open race report</a></article>`
}

export async function writeBatchReport(output, { workers, cases }) {
  const passed = cases.filter(item => item.ok).length
  const html = `${REPORT_HEAD}<h1>Race previews · ${passed} of ${cases.length} passed</h1>
<p>${workers} concurrent slot(s) · <a href="batch.json">Batch results</a></p>
<div class="captures batch">${cases.map(batchCard).join('')}</div></main></body></html>\n`
  await Promise.all([
    writeFile(join(output, 'batch.json'), `${JSON.stringify({ workers, cases }, null, JSON_INDENT)}\n`),
    writeFile(join(output, 'index.html'), html),
  ])
}

function html(current, baseline) {
  const reasons = baseline ? mismatchReasons(current, baseline) : []
  const compare = Boolean(baseline && !reasons.length && completePerformance(current) && completePerformance(baseline))
  return `${REPORT_HEAD}<h1>Race review · ${escapeHtml(current.scenario.track)}</h1>${comparisonNote(baseline, reasons, compare)}
<div class="captures">${baseline ? capturePanel('Baseline', 'baseline.png', baseline) : ''}${capturePanel('Candidate', 'final.png', current)}</div>
${current.workers > 1 ? '<p>Parallel capture. Use --workers 1 for performance measurements.</p>' : `<section><h2>Performance diagnostic</h2><p>Browser measurements from a short sample; CPU frame excludes asynchronous GPU work. Headless/software rendering and frame capture can affect timings. This is not device FPS certification.</p>
<div class="scroll">${performanceTable(current, baseline, compare)}</div></section>`}
${framePanel(current.frames ?? [])}<p><a href="report.json">Raw report JSON</a></p></main></body></html>\n`
}

/** Write a portable, local-only review bundle beside the actual captured frames. */
export async function writeReport(output, manifest, baselineDirectory) {
  await access(join(output, 'final.png'))
  const baseline = baselineDirectory ? JSON.parse(await readFile(join(baselineDirectory, 'report.json'), 'utf8')) : null
  if (baseline) await copyFile(join(baselineDirectory, 'final.png'), join(output, 'baseline.png'))
  await Promise.all([
    writeFile(join(output, 'report.json'), `${JSON.stringify(manifest, null, JSON_INDENT)}\n`),
    writeFile(join(output, 'index.html'), html(manifest, baseline)),
  ])
}

export async function writeEditorReport(output, manifest) {
  const { editor, surface, input, points, checkpoints, choices, race, testDrive, launch } = manifest
  const frames = testDrive
    ? [['draft', 'Unsaved draft'], ['final', 'Test drive'], ['return-to-editor', 'Back in the editor']]
    : [['blank', 'New track'], ['first-turn', 'First swipe'], ['circuit', 'Closed circuit'], ['props', 'Scenery'], ['final', 'Race']]
  if (launch === 'drag') frames.splice(1, 0, ['start-preview', 'Drive from here preview'])
  const tiles = frames.map(([name, title]) => `<article><h2>${title}</h2><a href="${name}.png"><img src="${name}.png" alt="${title}"></a></article>`)
  const checkpointLabel = checkpoints.length === 1 ? 'checkpoint' : 'checkpoints'
  const draftDetail = testDrive ? `${escapeHtml(testDrive)} road` : `${choices.length} scenery controls`
  const driveDetail = testDrive
    ? `Test drive at ${number(race.elapsed)} s · ${escapeHtml(race.surface)}`
    : `Race at ${number(race.elapsed)} s · ${escapeHtml(race.surface)} · steering active in ${escapeHtml(race.steerSamples)} of ${escapeHtml(race.runningSamples)} samples`
  const html = `${REPORT_HEAD}<h1>Track builder · ${escapeHtml(editor)}</h1>
<p>${escapeHtml(surface)} · ${escapeHtml(input)} · ${escapeHtml(points)} points · ${checkpoints.length} ${checkpointLabel} · ${draftDetail}</p>
<p>${driveDetail}</p>
<div class="captures batch">${tiles.join('')}</div><p><a href="report.json">Raw report JSON</a></p></main></body></html>\n`
  await Promise.all([
    writeFile(join(output, 'report.json'), `${JSON.stringify(manifest, null, JSON_INDENT)}\n`),
    writeFile(join(output, 'index.html'), html),
  ])
}
