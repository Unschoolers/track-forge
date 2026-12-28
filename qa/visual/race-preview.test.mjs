import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { batchOptions, loadOptions, optionsFor } from './race-preview.mjs'

test('fast defaults and mobile-first presets', () => {
  const options = optionsFor({}, undefined, new Date('2026-01-01T00:00:00Z'))
  assert.equal(options.track, 'Greenway GP')
  assert.equal(options.seconds, 8)
  assert.deepEqual(options.viewport, { width: 844, height: 390 })
  assert.match(options.output, /qa[/\\]results[/\\]race-preview[/\\]2026-01-01/)
  assert.deepEqual(optionsFor({ size: 'hd' }).viewport, { width: 1920, height: 1080 })
})

test('baseline reuses source, graphics, viewport, seed and target', () => {
  const baseline = { scenario: { track: 'City harbor', seed: 42, weather: 'thunderstorm', lighting: 'night', quality: 'high', viewport: { width: 390, height: 844 }, seconds: 8, progress: .4 }, sourceFile: 'track.json', software: true, captureFrames: 5 }
  const options = optionsFor({ baseline: 'previous' }, baseline)
  assert.equal(options.file, resolve('track.json'))
  assert.equal(options.track, 'City harbor')
  assert.equal(options.progress, .4)
  assert.equal(options.weather, 'thunderstorm')
  assert.equal(options.seed, 42)
  assert.equal(options.frames, 5)
  assert.equal(options.software, true)
  assert.deepEqual(options.viewport, baseline.scenario.viewport)
  assert.equal(optionsFor({ seconds: '5' }, baseline).progress, undefined)
  assert.equal(optionsFor({ track: 'Greenway GP' }, baseline).file, undefined)
})

test('rejects misleading options and external network hosts', () => {
  for (const options of [{ track: 'A', file: 'b.json' }, { progress: '.5', seconds: '4' }, { progress: '1' }, { frames: '31' }, { seed: '-1' }, { quality: 'ultra' }, { seconds: '' }, { url: 'https://example.com' }, { url: 'http://localhost:4174/game' }]) {
    assert.throws(() => optionsFor(options))
  }
  assert.equal(optionsFor({ url: 'http://127.0.0.1:4174' }).url, 'http://127.0.0.1:4174')
})

test('loads named batch cases with shared flags and case-specific settings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'race-preview-batch-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manifest = join(root, 'scenarios.json')
  const output = join(root, 'capture')
  await writeFile(manifest, JSON.stringify([
    { id: 'Meadow-day', track: 'Greenway GP', seconds: 4, frames: 0 },
    { id: 'harbor_night', file: 'harbor.trackforge.json', progress: .4, size: 'portrait', lighting: 'night' },
  ]))
  const options = await loadOptions(['--batch', manifest, '--out', output, '--workers', '1', '--quality', 'high', '--url', 'http://127.0.0.1:4174'])
  assert.equal(options.workers, 1)
  assert.equal(options.url, 'http://127.0.0.1:4174')
  assert.deepEqual(options.jobs.map(job => job.output), [join(output, 'Meadow-day'), join(output, 'harbor_night')])
  const [meadow, harbor] = options.jobs
  assert.equal(meadow.track, 'Greenway GP')
  assert.equal(meadow.seconds, 4)
  assert.equal(meadow.frames, 0)
  assert.equal(harbor.file, resolve('harbor.trackforge.json'))
  assert.equal(harbor.progress, .4)
  assert.equal(harbor.lighting, 'night')
  assert.equal(harbor.quality, 'high')
  assert.deepEqual(harbor.viewport, { width: 390, height: 844 })
})

test('resolves editor matrix IDs, viewports and capture options alongside a race', async () => {
  const output = resolve('qa/results/editor-matrix')
  const { jobs } = await batchOptions({ out: output, quality: 'low', seed: '42' }, [
    { id: 'swipe', editor: ['grass', 'desert'], surface: ['mixed'], size: ['portrait', 'phone'], input: ['mouse'], quality: 'high' },
    { id: 'playroom', editor: 'kids-room', seed: 7 },
    { id: 'race', track: 'Greenway GP', progress: .4 },
  ])
  assert.deepEqual(jobs.map(job => job.id), [
    'swipe-grass-mixed-portrait-mouse', 'swipe-grass-mixed-phone-mouse',
    'swipe-desert-mixed-portrait-mouse', 'swipe-desert-mixed-phone-mouse', 'playroom', 'race',
  ])
  assert.deepEqual(jobs.map(job => job.output), jobs.map(job => join(output, job.id)))
  const portrait = { width: 390, height: 844 }
  const landscape = { width: 844, height: 390 }
  assert.deepEqual(jobs.slice(0, 5).map(({ editor, surface, input, viewport, quality, seed }) =>
    [editor, surface, input, viewport, quality, seed]), [
    ['grass', 'mixed', 'mouse', portrait, 'high', 42],
    ['grass', 'mixed', 'mouse', landscape, 'high', 42],
    ['desert', 'mixed', 'mouse', portrait, 'high', 42],
    ['desert', 'mixed', 'mouse', landscape, 'high', 42],
    ['kids-room', 'street', 'touch', landscape, 'low', 7],
  ])
  assert.equal(jobs.at(-1).progress, .4)
})

test('rejects generated ID collisions, race-only editor fields and race baselines', async () => {
  const editor = { id: 'swipe', editor: ['grass'] }
  await assert.rejects(batchOptions({}, [editor, { id: 'SWIPE-grass' }]), /Duplicate race id/)
  for (const field of ['track', 'file', 'lighting', 'weather', 'seconds', 'progress', 'frames']) {
    await assert.rejects(batchOptions({}, [{ ...editor, [field]: 'race-only' }]), { message: `Invalid race field: ${field}` })
  }
  await assert.rejects(batchOptions({}, [{ ...editor, input: ['gamepad'] }]), /Invalid --input/)
  await assert.rejects(batchOptions({ weather: 'clear' }, [editor]), /Editor cases do not accept --weather/)
  await assert.rejects(batchOptions({ baseline: 'unused-baseline' }, [editor]), /Editor cases do not accept a race baseline/)
})

test('test-drive presets cover both road shapes with both input methods', async () => {
  const batch = new URL('./editor-test-drive-cases.json', import.meta.url)
  const { jobs } = await loadOptions(['--batch', fileURLToPath(batch)])
  assert.deepEqual(jobs.map(({ testDrive, input, launch }) => [testDrive, input, launch]), [
    ['partial', 'touch', 'tap'], ['partial', 'mouse', 'drag'], ['closed', 'touch', 'drag'], ['closed', 'mouse', 'tap'],
  ])
  const { jobs: savedRace } = await batchOptions({}, [{ id: 'builder', editor: 'grass' }])
  assert.equal(savedRace[0].testDrive, undefined)
  await assert.rejects(batchOptions({}, [{ id: 'builder', editor: 'grass', testDrive: 'invalid' }]), /choose partial, closed/)
  await assert.rejects(batchOptions({}, [{ id: 'race', testDrive: 'closed' }]), /Invalid race field: testDrive/)
  await assert.rejects(batchOptions({}, [{ id: 'builder', editor: 'grass', launch: 'drag' }]), /launch requires a testDrive case/)
  await assert.rejects(batchOptions({}, [{ id: 'builder', editor: 'grass', testDrive: 'closed', launch: 'invalid' }]), /choose tap, drag/)
})

test('rejects unsafe case IDs, per-case destination settings and invalid worker limits', async () => {
  for (const id of ['', '.', '..', '../outside', '/absolute', 'nested/child', 'nested\\child']) {
    await assert.rejects(batchOptions({}, [{ id }]), /alphanumeric id/)
  }
  const valid = [{ id: 'Meadow' }]
  await assert.rejects(batchOptions({}, [...valid, { id: 'meadow' }]), /Duplicate race id/)
  for (const field of ['out', 'output', 'url', 'baseline', 'credentials', 'software', 'workers']) {
    await assert.rejects(batchOptions({}, [{ id: 'meadow', [field]: 'unsafe' }]), /Invalid race field/)
  }
  await assert.rejects(batchOptions({ url: 'http://user:password@localhost:4174' }, valid), /loopback dev server/)
  for (const workers of ['0', '9', '1.5']) {
    await assert.rejects(batchOptions({ workers }, valid), /Invalid --workers/)
  }
  await assert.rejects(loadOptions(['--workers', '1']), /--workers requires --batch/)
})

test('inherits one rendering mode from batch baselines and rejects mixed modes', async t => {
  const baseline = await mkdtemp(join(tmpdir(), 'race-preview-baselines-'))
  t.after(() => rm(baseline, { recursive: true, force: true }))
  const entries = [{ id: 'meadow' }, { id: 'harbor' }]
  const report = { schemaVersion: 1, result: { targetReached: true }, software: true }
  for (const { id } of entries) {
    await mkdir(join(baseline, id))
    await writeFile(join(baseline, id, 'report.json'), JSON.stringify(report))
  }
  const options = await batchOptions({ baseline }, entries)
  assert.equal(options.software, true)
  assert.deepEqual(options.jobs.map(job => job.software), [true, true])
  assert.deepEqual(options.jobs.map(job => job.baselineDirectory), entries.map(({ id }) => join(baseline, id)))
  await writeFile(join(baseline, 'harbor', 'report.json'), JSON.stringify({ ...report, software: false }))
  await assert.rejects(batchOptions({ baseline }, entries), /one Chromium rendering mode/)
  const forced = await batchOptions({ baseline, software: true }, entries)
  assert.equal(forced.software, true)
  assert.deepEqual(forced.jobs.map(job => job.software), [true, true])
})
