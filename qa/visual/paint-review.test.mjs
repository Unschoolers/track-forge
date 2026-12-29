import assert from 'node:assert/strict'
import { test } from 'node:test'
import { paintGallery } from './paint-gallery.mjs'
import { verifyReferences } from './paint-review.mjs'

const feature = 'test-roof'
const cell = {
  variant: 0, coverage: .25, bakedCoverage: .25, overlap: 1, finishes: ['Red', 'Slate'],
  artwork: { source: 'original', baked: 'baked', mask: 'mask', colors: ['red', 'slate'] },
}
const normal = {
  kind: 'height', path: 'roof.png', width: 96, height: 96, cells: [{ issues: [] }],
  artwork: { source: 'diffuse', normal: 'normal', northwest: 'northwest', southeast: 'southeast' },
}
const report = {
  counts: { sources: 2, bakes: 1, paintable: 1, finishes: 2, normals: 1, normalCells: 1, exempt: 1 }, issues: [],
  assets: [
    { mode: 'magenta', path: 'roof.webp', feature, normal, cells: [cell] },
    { mode: 'fixed', path: 'flowers.webp', sample: 'flowers', normal: { kind: 'none', reason: 'Retired' }, cells: [] },
  ],
}
const placement = { feature, variant: 0, finish: 1, count: 2 }
const track = {
  name: '<img onerror="alert()">', zoneCells: 3, paintChunks: 1, trees: 0, propsByKind: {},
  placementsByKind: { town: 2 }, finishes: [placement],
}

test('the review shows source, bake, mask, every finish and fixed art without a track', () => {
  const html = paintGallery(report, [])
  assert.deepEqual([...html.matchAll(/<img loading="lazy" src="([^"]+)"/g)].map(match => match[1]),
    ['diffuse', 'normal', 'northwest', 'southeast', 'original', 'baked', 'mask', 'red', 'slate', 'flowers'])
  assert.match(html, /roof.png · 96 × 96/)
  assert.match(html, /No normal map · Retired/)
  assert.match(html, /100\.0% mask overlap/)
  assert.doesNotMatch(html, /<article>/)
})

test('the gallery escapes track labels and sums usage only for the matching finish', () => {
  const html = paintGallery(report, [track, track, { ...track, finishes: [] }])
  assert.match(html, /&lt;img onerror=&quot;alert\(\)&quot;&gt;/)
  assert.doesNotMatch(html, /<img onerror=/)
  assert.match(html, /Fixed colors only/)
  assert.match(html, /2 · Slate · ×4/)
  assert.equal(html.match(/<figure class="used">/g)?.length, 1)
})

test('reference coverage requires the exact asset, variant and finish', () => {
  verifyReferences(report.assets, [track])
  for (const mismatch of [{ feature: 'missing' }, { variant: 1 }, { finish: 2 }]) {
    const invalid = { ...track, finishes: [{ ...placement, ...mismatch }] }
    assert.throws(() => verifyReferences(report.assets, [invalid]), /Missing artwork/)
  }
})
