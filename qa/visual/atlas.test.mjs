import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atlasIssues } from './atlas.mjs'

function proof() {
  const lighting = ['day', 'night'].map(mode => ({
    mode,
    strips: [{
      label: 'cheer', repeats: true, minimumSolidWorldArea: 720,
      frames: Array.from({ length: 4 }, (_, i) => ({
        visiblePixels: 1200, edgeInset: 4, solidWorldArea: 900, pixelHash: `${mode}-${i}`,
      })),
    }],
  }))
  const report = { sections: [{ rows: [{ lighting, label: 'Fans' }] }], scaleReference: { visiblePixels: 54 } }
  return { report, strip: lighting[0].strips[0] }
}

test('uses real world scale as well as source pixel coverage', () => {
  const { report, strip } = proof()
  assert.deepEqual(atlasIssues(report), [])
  strip.frames[0].solidWorldArea = 518
  strip.frames[1].edgeInset = 0
  strip.frames[2].visiblePixels = 0
  const issues = atlasIssues(report).join(' ')
  assert.match(issues, /pose 1 covers 518/)
  assert.match(issues, /pose 2 touches/)
  assert.match(issues, /pose 3 is empty/)
})

test('flags frozen poses, broken loops and missing lighting changes', () => {
  const { report, strip } = proof()
  strip.frames[0].pixelHash = 'night-0'
  strip.frames[2].pixelHash = strip.frames[1].pixelHash
  strip.repeats = false
  const issues = atlasIssues(report).join('\n')
  assert.match(issues, /identical day and night/)
  assert.match(issues, /did not loop/)
  assert.match(issues, /four distinct poses/)
})

test('checks full-bleed world materials for transparency and duplicate texture or prop variants', () => {
  const row = {
    label: 'Desert road', distinct: true,
    lighting: ['day', 'night'].map(mode => ({ mode, strips: ['street', 'dirt', 'ice'].map(label => ({
      label, opaque: true,
      frames: [{ visiblePixels: 16, opaquePixels: 16, source: { width: 4, height: 4 }, edgeInset: 0, pixelHash: mode + label }],
    })) })),
  }
  const report = { sections: [{ rows: [row] }], scaleReference: { visiblePixels: 10 } }
  assert.deepEqual(atlasIssues(report), [])
  row.lighting[0].strips[1].frames[0].opaquePixels--
  row.lighting[1].strips[2].frames[0].pixelHash = 'nightstreet'
  const failures = atlasIssues(report).join('\n')
  assert.match(failures, /Desert road .*day .*dirt, .*transparent/)
  assert.match(failures, /Desert road .*night .*duplicate/)
})
