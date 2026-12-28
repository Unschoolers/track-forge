import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { writeBatchReport, writeEditorReport, writeReport } from './race-preview-report.mjs'

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    scenario: { track: 'Greenway GP', trackFingerprint: 'hash', lighting: 'day', weather: 'clear', quality: 'medium', seed: 2, viewport: { width: 844, height: 390 }, seconds: 8, progress: null },
    result: { elapsed: 8.1, pathIndex: 105, x: 100, y: 15.2, grid: [3, 2, 0, 1], position: 1, runningSamples: 39, streetSamples: 34, steerSamples: 5, brakeSamples: 1, targetReached: true },
    performance: { status: 'complete', sampleCount: 140, sampleDurationMs: 5010, cpuFrameMs: { p50: 2, p95: 6, p99: 8 } },
    frames: [{ filename: 'frame-0000.jpg', timestamp: 100 }, { filename: 'frame-0001.jpg', timestamp: 100.05 }],
    errors: [], ...overrides,
  }
}

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'race-preview-report-'))
  try {
    const current = join(root, 'current')
    const baseline = join(root, 'baseline')
    await Promise.all([mkdir(current), mkdir(baseline)])
    await Promise.all([writeFile(join(current, 'final.png'), 'current image'), writeFile(join(baseline, 'final.png'), 'baseline image')])
    await run(current, baseline)
  } finally { await rm(root, { recursive: true, force: true }) }
}

test('writes evidence, escapes track names and errors, and links only safe local frame files', async () => fixture(async current => {
  const sample = manifest()
  sample.scenario.track = '<script>alert("track")</script>'
  sample.errors = ['<img src=x onerror=alert(1)>']
  sample.frames.push({ filename: '../escape.png', timestamp: 101 }, { filename: 'javascript:alert(1)', timestamp: 102 })
  await writeReport(current, sample)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.ok(html.includes('&lt;script&gt;alert(&quot;track&quot;)&lt;/script&gt;'))
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(html.includes('src="final.png"'))
  assert.ok(html.includes('src="frame-0001.jpg"'))
  assert.ok(html.includes('+0.05 s'))
  assert.ok(!html.includes('src="../escape.png"'))
  assert.ok(!html.includes('javascript:alert(1)'))
  assert.ok(html.includes('not device FPS certification'))
  assert.deepEqual(JSON.parse(await readFile(join(current, 'report.json'), 'utf8')), sample)
}))

test('compares only matched complete reports, preserves screenshots and uses absolute ms deltas', async () => fixture(async (current, baseline) => {
  const sample = manifest()
  const prior = manifest({ performance: { ...sample.performance, cpuFrameMs: { p50: 3, p95: 5, p99: 8 } } })
  await writeReport(baseline, prior)
  await writeReport(current, sample, baseline)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.ok(html.includes('capture settings and starting grid match'))
  assert.ok(html.includes('Δ -1.00 ms'))
  assert.ok(html.includes('Δ +1.00 ms'))
  assert.equal(await readFile(join(current, 'baseline.png'), 'utf8'), 'baseline image')
  assert.ok(html.includes('src="baseline.png"'))
}))

test('withholds deltas for different fingerprints/settings, actual grid, or incomplete measurements', async () => fixture(async (current, baseline) => {
  const sample = manifest()
  await writeReport(baseline, { ...sample, scenario: { ...sample.scenario, trackFingerprint: 'different', weather: 'snowstorm' }, result: { ...sample.result, grid: [0, 1, 2, 3] } })
  await writeReport(current, sample, baseline)
  const mismatch = await readFile(join(current, 'index.html'), 'utf8')
  assert.ok(mismatch.includes('Not comparable: trackFingerprint, weather, starting grid'))
  assert.ok(!mismatch.includes('Δ '))
  await writeReport(baseline, { ...sample, software: true, captureFrames: 0 })
  await writeReport(current, { ...sample, software: false, captureFrames: 12 }, baseline)
  const captureMismatch = await readFile(join(current, 'index.html'), 'utf8')
  assert.ok(captureMismatch.includes('Not comparable: software, captureFrames'))
  assert.ok(!captureMismatch.includes('Δ '))
  await writeReport(baseline, { ...sample, performance: { ...sample.performance, status: 'interrupted' } })
  await writeReport(current, sample, baseline)
  const incomplete = await readFile(join(current, 'index.html'), 'utf8')
  assert.ok(incomplete.includes('performance sampling is incomplete'))
  assert.ok(!incomplete.includes('Δ '))
}))

test('batch index retains case order and links failed and successful evidence', async () => fixture(async current => {
  const batch = { workers: 2, cases: [
    { id: 'z-failed', ok: false, elapsedMs: 2100, error: '<img src=x onerror="alert(1)">' },
    { id: 'a-passed', ok: true, elapsedMs: 350 },
  ] }
  await writeBatchReport(current, batch)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.match(html, /1 of 2 passed/)
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/)
  assert.doesNotMatch(html, /<img src=x/)
  assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [
    'batch.json', 'z-failed/failure.txt', 'a-passed/index.html',
  ])
  assert.match(html, /src="a-passed\/final\.png"/)
  assert.doesNotMatch(html, /src="z-failed\/final\.png"/)
  assert.deepEqual(JSON.parse(await readFile(join(current, 'batch.json'), 'utf8')), batch)
}))

test('editor report escapes scenario text and links each capture in order', async () => fixture(async current => {
  const sample = {
    editor: '<script>alert("editor")</script>', surface: 'street & dirt', input: '"touch"',
    points: 64, checkpoints: [0.4], choices: ['tree', 'erase-scenery'],
    race: { elapsed: 1.35, surface: 'dirt', steerSamples: 5, runningSamples: 7 },
  }
  await writeEditorReport(current, sample)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.match(html, /Track builder · &lt;script&gt;alert\(&quot;editor&quot;\)&lt;\/script&gt;/)
  assert.match(html, /street &amp; dirt · &quot;touch&quot; · 64 points · 1 checkpoint · 2 scenery controls/)
  assert.match(html, /Race at 1\.35 s · dirt · steering active in 5 of 7 samples/)
  assert.doesNotMatch(html, /<script>/)
  const frames = ['blank.png', 'first-turn.png', 'circuit.png', 'props.png', 'final.png']
  assert.deepEqual([...html.matchAll(/src="([^"]+)"/g)].map(match => match[1]), frames)
  assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [...frames, 'report.json'])
  assert.deepEqual(JSON.parse(await readFile(join(current, 'report.json'), 'utf8')), sample)
}))

test('test-drive report shows the unsaved draft, live race and restored editor in order', async () => fixture(async current => {
  const sample = {
    editor: 'grass', surface: 'street', input: 'touch', testDrive: 'partial',
    points: 18, checkpoints: [], race: { elapsed: 1.25, surface: 'street', speed: 105 },
  }
  await writeEditorReport(current, sample)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.match(html, /18 points · 0 checkpoints · partial road/)
  assert.match(html, /Test drive at 1\.25 s · street/)
  assert.deepEqual([...html.matchAll(/src="([^"]+)"/g)].map(match => match[1]), [
    'draft.png', 'final.png', 'return-to-editor.png',
  ])
  assert.deepEqual(JSON.parse(await readFile(join(current, 'report.json'), 'utf8')), sample)
  await writeEditorReport(current, { ...sample, launch: 'drag' })
  const dragHtml = await readFile(join(current, 'index.html'), 'utf8')
  assert.deepEqual([...dragHtml.matchAll(/src="([^"]+)"/g)].map(match => match[1]), [
    'draft.png', 'start-preview.png', 'final.png', 'return-to-editor.png',
  ])
}))

test('concurrent reports retain null performance and withhold timing diagnostics', async () => fixture(async (current, baseline) => {
  await writeReport(baseline, manifest())
  const sample = manifest({ workers: 2, performance: null })
  await writeReport(current, sample, baseline)
  const html = await readFile(join(current, 'index.html'), 'utf8')
  assert.match(html, /Use --workers 1 for performance measurements/)
  assert.match(html, /src="baseline\.png"/)
  assert.doesNotMatch(html, /Performance diagnostic|Δ /)
  assert.deepEqual(JSON.parse(await readFile(join(current, 'report.json'), 'utf8')), sample)
}))
