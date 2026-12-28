import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { writeComparison } from './compare-report.mjs'

function scene() {
  return {
    schemaVersion: 1, browserVersion: '158', revision: { commit: 'aacde240ad12', dirty: false },
    scenario: { trackFingerprint: 'fixed', track: '</script><script>attack()</script>$&', viewport: { width: 844, height: 390 } },
    captures: { race: { file: 'race.png', grid: [0, 1] }, editor: { file: 'editor.png', camera: { zoom: 1 } } },
    errors: [],
  }
}

async function comparison(t, first, second) {
  const root = await mkdtemp(join(tmpdir(), 'compare-scenes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [label, report] of [['before', first], ['after', second]]) {
    const path = join(root, label)
    await mkdir(path)
    await writeFile(join(path, 'report.json'), JSON.stringify(report))
    for (const view of ['race', 'editor']) await writeFile(join(path, `${view}.png`), `${view}-${label}`)
  }
  const output = join(root, 'index.html')
  await writeComparison(join(root, 'before'), join(root, 'after'), output)
  return readFile(output, 'utf8')
}

test('embeds both sets of images offline and keeps the track title inert', async t => {
  const next = scene()
  next.revision.dirty = true
  const html = await comparison(t, scene(), next)
  assert.ok(!html.includes(next.scenario.track))
  const data = JSON.parse(html.match(/<script id="captures" type="application\/json">(.*?)<\/script>/)[1])
  assert.equal(data.scenario.track, next.scenario.track)
  assert.deepEqual(data.views, ['race', 'editor'])
  assert.equal(data.after.label, 'aacde240 + edits')
  assert.equal(Buffer.from(data.after.images.race, 'base64').toString(), 'race-after')
  assert.equal(Buffer.from(data.before.images.editor, 'base64').toString(), 'editor-before')
})

test('rejects failed or mismatched captures', async t => {
  const invalid = [
    [s => s.errors.push('draw failed'), /successful scene/],
    [s => { s.scenario.trackFingerprint = 'other' }, /scenario/],
    [s => { s.browserVersion = '159' }, /browserVersion/],
    [s => { s.scenario.viewport.width++ }, /scenario/],
    [s => { s.captures.race.grid.reverse() }, /captures/],
    [s => { s.captures.editor.camera.zoom = 2 }, /captures/],
  ]
  for (const [change, expected] of invalid) {
    const next = scene()
    change(next)
    await assert.rejects(comparison(t, scene(), next), expected)
  }
})

test('never resolves paths supplied in the capture metadata', async t => {
  const input = scene()
  input.captures.race.file = '../race.png'
  await assert.rejects(comparison(t, input, input), /Unexpected filename/)
})
