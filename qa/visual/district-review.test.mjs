import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { lakesideExport } from '../scene-check/fixture.mjs'
import { checkReviewCaptures, parseReviewOptions, runReview } from './district-review.mjs'
import { capturePlan } from './district-review-captures.mjs'
import { loadReviewRuntime, prepareReviewCourse } from './review-course.mjs'

let server
let runtime

before(async () => {
  server = await createServer({ logLevel: 'warn', server: { hmr: false, watch: null } })
  runtime = await loadReviewRuntime(server)
})

after(async () => { await server?.close() })

function cityCourse() {
  const source = JSON.parse(lakesideExport().toString('utf8'))
  source.track.environmentId = 'cityscape'
  source.track.scenery = [{ kind: 'city-house', x: -220, y: -315, rotation: 0, scale: 1 }]
  return source
}

const CITY_RECIPE = {
  environment: 'cityscape',
  paint: [
    { material: 0, radius: 112, opacity: 1, points: [[-320, 250], [-430, 210]] },
    { material: 1, radius: 64, opacity: 0.8, points: [[-220, 260]] },
    { material: 2, radius: 64, opacity: 0.9, points: [[400, 210]] },
  ],
  zones: [
    { kind: 'city-old-town', radius: 112, density: 80, seed: 5, points: [[-320, 300], [-450, 280]] },
    { kind: 'spectators', radius: 48, density: 100, seed: 12, points: [[-130, 185]] },
  ],
}

test('reuses real production brush and import contracts and preserves the hidden Meadow layer', async () => {
  const source = cityCourse()
  const content = JSON.stringify(source)
  const first = await prepareReviewCourse(content, CITY_RECIPE, runtime)
  const second = await prepareReviewCourse(content, CITY_RECIPE, runtime)
  assert.deepEqual(first, second)
  assert.deepEqual(first.source, source)
  const { cityscapeAppearance, ...otherFields } = first.candidate.track
  assert.deepEqual(otherFields, source.track)
  assert.ok(cityscapeAppearance.texturePaint.length > 2)
  assert.ok(cityscapeAppearance.sceneryZones.length > 1)
  assert.deepEqual(new Set(cityscapeAppearance.sceneryZones.map(cell => cell.kind)), new Set(['city-old-town', 'spectators']))
  const imported = runtime.parseTrackImport(JSON.stringify(first.candidate))
  assert.ok(imported.ok)
  assert.deepEqual(imported.track.cityscapeAppearance, cityscapeAppearance)
  assert.deepEqual(JSON.parse(content), source)
})

test('reviews compact City zones and preserves the exact decoded cells in both layers', async () => {
  const { LEGACY_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_CELL_HALF_SIZE } = await server.ssrLoadModule('/src/domain/track/sceneryZones.ts')
  const source = cityCourse()
  const meadow = Array.from({ length: LEGACY_ZONE_CELLS + 1 }, (_, x) => ({ x, y: -1, kind: 'forest', density: 70, seed: 2 }))
  const city = meadow.map(cell => ({ ...cell, kind: 'city-old-town' }))
  source.track.sceneryZones = meadow
  source.track.cityscapeAppearance = { sceneryZones: city }
  source.track = runtime.encodeTrackZones(source.track)
  const x = LEGACY_ZONE_CELLS
  const brush = { kind: 'city-park', density: 90, seed: 3, radius: 1, points: [[x * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE, -ZONE_CELL_HALF_SIZE]] }
  const recipe = { environment: 'cityscape', zones: [brush] }
  const { candidate, summary } = await prepareReviewCourse(JSON.stringify(source), recipe, runtime)
  assert.deepEqual(candidate.track.sceneryZones, source.track.sceneryZones)
  assert.ok(!Array.isArray(candidate.track.cityscapeAppearance.sceneryZones))
  assert.deepEqual(summary.zonesByKind, { 'city-old-town': LEGACY_ZONE_CELLS, 'city-park': 1 })
  const imported = runtime.parseTrackImport(JSON.stringify(candidate))
  assert.ok(imported.ok)
  assert.deepEqual(imported.track.sceneryZones, meadow)
  assert.deepEqual(imported.track.cityscapeAppearance.sceneryZones, [
    ...city.slice(0, -1), { x, y: -1, kind: brush.kind, density: brush.density, seed: brush.seed },
  ])

  source.track.cityscapeAppearance.sceneryZones.version = 0
  await assert.rejects(prepareReviewCourse(JSON.stringify(source), recipe, runtime), /did not preserve sceneryZones/)
})

test('paints Meadow with its existing fields, not the City palette', async () => {
  const source = JSON.parse(lakesideExport().toString('utf8'))
  const recipe = {
    environment: 'grass',
    paint: [{ material: 2, radius: 64, opacity: 1, points: [[-220, 300], [-120, 300]] }],
    zones: [{ kind: 'rocky', density: 90, seed: 3, radius: 48, points: [[-100, 320]] }],
  }
  const { candidate } = await prepareReviewCourse(JSON.stringify(source), recipe, runtime)
  assert.ok(candidate.track.texturePaint.length)
  assert.ok(candidate.track.sceneryZones.some(cell => cell.kind === 'rocky'))
  assert.ok(!candidate.track.cityscapeAppearance)
})

test('fails for mismatched environment, invalid kind, invalid material, path and zone capacity', async () => {
  const content = JSON.stringify(cityCourse())
  await assert.rejects(prepareReviewCourse(content, { ...CITY_RECIPE, environment: 'grass' }, runtime), /environment does not match/)
  const invalidKind = { ...CITY_RECIPE.zones[0], kind: 'forest' }
  await assert.rejects(prepareReviewCourse(content, { environment: 'cityscape', zones: [invalidKind] }, runtime), /Invalid zone kind/)
  const invalidMaterial = { ...CITY_RECIPE.paint[0], material: 4 }
  await assert.rejects(prepareReviewCourse(content, { environment: 'cityscape', paint: [invalidMaterial] }, runtime), /Invalid texture material/)
  const invalidPath = { ...CITY_RECIPE.paint[0], points: [[null, 0]] }
  await assert.rejects(prepareReviewCourse(content, { environment: 'cityscape', paint: [invalidPath] }, runtime), /Invalid radius or path/)
  const { MAX_ZONE_CELLS, ZONE_CELL_SIZE } = await server.ssrLoadModule('/src/domain/track/sceneryZones.ts')
  const oversized = [{ ...CITY_RECIPE.zones[0], radius: ZONE_CELL_SIZE, points: [[0, 0], [MAX_ZONE_CELLS * ZONE_CELL_SIZE, 0]] }]
  await assert.rejects(prepareReviewCourse(content, { environment: 'cityscape', zones: oversized }, runtime), /rejected: capacity/)
})

test('a valid signed course becomes a local unsigned review copy without changing the original payload', async () => {
  const signed = await server.ssrLoadModule('/src/application/library/trackSignature.ts')
  const keys = await signed.createTrackSigningKey()
  const source = cityCourse()
  const input = await signed.serializeSignedTrack(source.track, async () => keys)
  const verified = await runtime.parseSharedTrackImport(input)
  assert.ok(verified.ok)
  const { candidate, source: local } = await prepareReviewCourse(input, CITY_RECIPE, runtime)
  assert.deepEqual(local.track, source.track)
  assert.ok(!('signature' in candidate))
  assert.ok(!('signature' in local))
  assert.ok((await runtime.parseSharedTrackImport(input)).ok)
})

test('requires both lighting reports, exact geometry metadata and the correct course fingerprint', () => {
  const report = mode => ({
    scenario: { trackFingerprint: 'painted', lighting: mode, track: 'Track', viewport: { width: 844, height: 390 } },
    browserVersion: 'browser', revision: { commit: 'sha', dirty: true }, captures: { editor: { camera: { x: 4 } } }, errors: [],
  })
  const captures = ['day', 'night'].map(mode => ({ subject: 'painted', mode, report: report(mode), images: { editor: { sha256: mode } } }))
  checkReviewCaptures(captures, { painted: 'painted' })
  assert.throws(() => checkReviewCaptures(captures.slice(1), { painted: 'painted' }), /Missing day\/night pair/)
  assert.throws(() => checkReviewCaptures(captures, { painted: 'wrong' }), /Unmatched scene/)
  captures[1].images.editor.sha256 = 'day'
  assert.throws(() => checkReviewCaptures(captures, { painted: 'painted' }), /Identical day\/night/)
  captures[1].images.editor.sha256 = 'night'
  captures[1].report.captures.editor.camera.x = 5
  assert.throws(() => checkReviewCaptures(captures, { painted: 'painted' }), /Unmatched scene/)
})

test('review CLI requires source and recipe and rejects contradictory options', () => {
  assert.throws(() => parseReviewOptions([]), /required/)
  const args = ['--track', 'source.trackforge', '--recipe', 'recipe.json']
  assert.throws(() => parseReviewOptions([...args, '--recipe-only', '--compare-source']), /requires scene capture/)
  assert.throws(() => parseReviewOptions([...args, '--view', 'editor', '--measure']), /requires a race capture/)
  const options = parseReviewOptions([...args, '--recipe-only', '--viewport', '390x844'])
  assert.ok(options.recipeOnly)
  assert.deepEqual(options.viewport, { width: 390, height: 844 })
})

test('accepts a generated environment without mixing it with a private course or recipe', () => {
  const args = ['--environment', 'desert', '--recipe-only']
  const options = parseReviewOptions(args)
  assert.equal(options.environment, 'desert')
  assert.equal(options.track, undefined)
  assert.equal(options.recipe, undefined)
  for (const option of ['--track', '--recipe']) {
    assert.throws(() => parseReviewOptions([...args, option, 'private']), /cannot be combined/)
  }
  assert.throws(() => parseReviewOptions(['--environment', '  ']), /required/)
  assert.throws(() => parseReviewOptions([...args, '--weather', 'windy']), /--weather expects/)
  assert.throws(() => parseReviewOptions([...args, '--weather', 'snowstorm', '--view', 'editor']), /requires a race capture/)
})

test('plans all race weather in both lighting modes and captures the weather-free editor once per lighting mode', () => {
  const options = parseReviewOptions(['--environment', 'all'])
  assert.deepEqual(capturePlan(options), [
    { mode: 'day', weather: 'clear', view: 'both' }, { mode: 'night', weather: 'clear', view: 'both' },
    { mode: 'day', weather: 'thunderstorm', view: 'race' }, { mode: 'night', weather: 'thunderstorm', view: 'race' },
    { mode: 'day', weather: 'snowstorm', view: 'race' }, { mode: 'night', weather: 'snowstorm', view: 'race' },
  ])
  assert.deepEqual(capturePlan({ ...options, view: 'editor' }), [
    { mode: 'day', weather: 'clear', view: 'editor' }, { mode: 'night', weather: 'clear', view: 'editor' },
  ])
})

test('validates each requested race weather and keeps the camera and grid matched across the matrix', () => {
  const plan = capturePlan({ view: 'both', weather: 'all' })
  const captures = plan.map(({ mode, view, weather }) => {
    const views = view === 'both' ? ['editor', 'race'] : ['race']
    const report = {
      scenario: { trackFingerprint: 'painted', lighting: mode, weather }, errors: [],
      captures: Object.fromEntries(views.map(name => [name, { file: `${name}.png` }])),
    }
    const images = Object.fromEntries(views.map(name => [name, { sha256: `${name}-${mode}-${weather}` }]))
    return { subject: 'painted', mode, view, weather, report, images }
  })
  assert.doesNotThrow(() => checkReviewCaptures(captures, { painted: 'painted' }, plan))
  assert.throws(() => checkReviewCaptures(captures.slice(0, -1), { painted: 'painted' }, plan), /Missing day\/night pair.*snowstorm/)
  captures.at(-1).report.scenario.weather = 'clear'
  assert.throws(() => checkReviewCaptures(captures, { painted: 'painted' }, plan), /Unmatched scene.*snowstorm/)
  captures.at(-1).report.scenario.weather = 'snowstorm'
  captures.at(-1).report.captures.race.playerStart = { x: 10 }
  assert.throws(() => checkReviewCaptures(captures, { painted: 'painted' }, plan), /check camera and starting grid/)
})

test('exports an all-environment matrix with each verified recipe, without browser captures', async t => {
  const root = await mkdtemp(join(tmpdir(), 'environment-matrix-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const options = parseReviewOptions(['--environment', 'all', '--recipe-only', '--out', 'matrix'], root)
  const report = await runReview(options)
  assert.equal(report.ok, true)
  assert.equal(report.recipeOnly, true)
  assert.deepEqual(report.entries.map(({ environment }) => environment), ['grass', 'cityscape', 'desert', 'kids-room'])
  for (const entry of report.entries) {
    assert.equal(entry.status, 'passed')
    assert.equal(entry.captures, 0)
    assert.equal(entry.gallery, null)
    const { courseHashes, summary } = JSON.parse(await readFile(join(options.output, entry.review), 'utf8'))
    assert.deepEqual(summary, entry.coverage)
    assert.notEqual(courseHashes.source, courseHashes.painted)
  }
  assert.deepEqual(JSON.parse(await readFile(join(options.output, 'review.json'), 'utf8')), report)
})

test('a working editor cannot hide a frozen night race or a missing image', () => {
  const captures = ['day', 'night'].map(mode => ({
    subject: 'source', mode,
    report: {
      scenario: { trackFingerprint: 'same', lighting: mode },
      captures: { editor: {}, race: {} }, errors: [],
    },
    images: { editor: { sha256: mode }, race: { sha256: 'frozen' } },
  }))
  assert.throws(() => checkReviewCaptures(captures, { source: 'same' }), /Identical day\/night.*race/)
  delete captures[1].images.race
  assert.throws(() => checkReviewCaptures(captures, { source: 'same' }), /Missing.*race/)
})

for (const environment of ['cityscape', 'desert']) {
  test(`generated ${environment} recipes replay byte for byte through private review and never overwrite a review`, async t => {
    const root = await mkdtemp(join(tmpdir(), 'environment-review-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const first = parseReviewOptions(['--environment', environment, '--recipe-only', '--out', 'first'], root)
    await runReview(first)
    const replay = parseReviewOptions([
      '--track', 'first/source.trackforge', '--recipe', 'first/recipe.json', '--recipe-only', '--out', 'replay',
    ], root)
    await runReview(replay)
    const read = (options, file) => readFile(join(options.output, file), 'utf8')
    const report = JSON.parse(await read(replay, 'review.json'))
    assert.equal(report.sourceUnchanged, true)
    assert.deepEqual(report.captures, [])
    await assert.rejects(runReview(first), { code: 'EEXIST' })
    for (const file of ['source.trackforge', 'painted.trackforge']) {
      assert.equal(await read(first, file), await read(replay, file))
    }
  })
}
