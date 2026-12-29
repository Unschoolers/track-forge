// CPU measurements only. Pass a fresh directory to also create importable scene-check courses.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'vite'
import { lakesideExport } from '../scene-check/fixture.mjs'

const WIDTH = 128
const REPEATS = 7
const HALF = 0.5
const TIME_DIGITS = 2
const MEDIUM_LAYER = 32_768
const LARGE_LAYER = 65_536
const START_X = 16
const STEP = 4
const VIEW = { left: 0, top: 0, right: 844, bottom: 390 }
const DRAG = Array.from({ length: 100 }, (_, i) => ({ x: START_X + i * STEP, y: 112 }))
const OUTPUT = process.argv[2]

function grid(count, kind) {
  const halfHeight = count / WIDTH * HALF
  return Array.from({ length: count }, (_, i) => ({
    x: i % WIDTH - WIDTH * HALF, y: Math.floor(i / WIDTH) - halfHeight, kind, density: 40, seed: 73,
  }))
}

function drag(runtime, cells, kind) {
  const begin = performance.now()
  const stroke = new runtime.ZoneStroke({ ...runtime.DEFAULT_ZONE_BRUSH, kind }, cells)
  let visible = 0
  for (const position of DRAG) {
    assert.equal(stroke.add(position), undefined)
    const preview = stroke.preview()
    visible += Array.from(preview.inBounds(VIEW)).length
  }
  const release = performance.now()
  const committed = stroke.materialize()
  const end = performance.now()
  assert.ok(committed && committed !== cells)
  return { dragMs: release - begin, materializeMs: end - release, visible }
}

function median(samples) {
  return Number(samples.sort((a, b) => a - b)[Math.floor(samples.length * HALF)].toFixed(TIME_DIGITS))
}

function measure(runtime, cells, kind) {
  const index = runtime.zoneCellIndex(cells)
  const warmup = drag(runtime, cells, kind)
  const samples = Array.from({ length: REPEATS }, () => drag(runtime, cells, kind))
  assert.ok(samples.every(sample => sample.visible === warmup.visible))
  assert.equal(runtime.zoneCellIndex(cells), index)
  return { kind, count: cells.length, updates: DRAG.length, dragMs: median(samples.map(s => s.dragMs)),
    materializeMs: median(samples.map(s => s.materializeMs)) }
}

async function course(runtime, cells, environmentId) {
  const { track } = JSON.parse(lakesideExport())
  track.environmentId = environmentId
  if (environmentId === 'grass') track.sceneryZones = cells
  else {
    delete track.sceneryZones
    track.cityscapeAppearance = { sceneryZones: cells }
  }
  const encoded = runtime.encodeTrackFile(track)
  const decoded = runtime.decodeTrack(JSON.parse(encoded).track, 1)
  assert.deepEqual(runtime.activeSceneryZones(decoded), cells)
  const name = `${environmentId}-${cells.length}.trackforge`
  if (OUTPUT) await writeFile(join(OUTPUT, name), encoded, { flag: 'wx' })
  return { name, bytes: Buffer.byteLength(encoded) }
}

const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, logLevel: 'error' })
try {
  const modules = ['editor/zoneBrush', 'track/zoneCellIndex', 'track/sceneryZones', 'track/trackFile', 'track/trackCodec', 'track/environmentAppearance']
  const runtime = Object.assign({}, ...await Promise.all(modules.map(path => server.ssrLoadModule(`/src/domain/${path}.ts`))))
  if (OUTPUT) await mkdir(OUTPUT, { recursive: true })
  for (const size of [runtime.LEGACY_ZONE_CELLS, MEDIUM_LAYER, LARGE_LAYER, runtime.MAX_ZONE_CELLS]) {
    const forest = grid(size, 'dark-forest')
    for (const kind of ['rocky', 'erase']) console.log(JSON.stringify(measure(runtime, forest, kind)))
    console.log(JSON.stringify(await course(runtime, forest, 'grass')))
    console.log(JSON.stringify(await course(runtime, grid(size, 'city-old-town'), 'cityscape')))
  }
} finally {
  await server.close()
}
