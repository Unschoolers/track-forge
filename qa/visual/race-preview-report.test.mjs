import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { writeReport } from './race-preview-report.mjs'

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
