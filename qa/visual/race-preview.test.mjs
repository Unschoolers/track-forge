import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { optionsFor } from './race-preview.mjs'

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
