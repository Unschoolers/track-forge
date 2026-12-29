import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { environmentCourse } from './environment-course.mjs'

const APPEARANCE_FIELDS = ['texturePaint', 'sceneryZones', 'cityscapeAppearance', 'desertAppearance']
let server
let catalogs

before(async () => {
  server = await createServer({ logLevel: 'warn', server: { middlewareMode: true, hmr: false, watch: null } })
  const [props, texture, zones, appearance, imports] = await Promise.all([
    server.ssrLoadModule('/src/domain/track/trackEnvironment.ts'),
    server.ssrLoadModule('/src/domain/track/texturePaint.ts'),
    server.ssrLoadModule('/src/domain/track/sceneryZones.ts'),
    server.ssrLoadModule('/src/domain/track/environmentAppearance.ts'),
    server.ssrLoadModule('/src/application/library/trackImport.ts'),
  ])
  catalogs = { ...props, ...texture, ...zones, ...appearance, ...imports }
})

after(async () => { await server?.close() })

function withoutAppearance(track) {
  const base = { ...track }
  for (const key of APPEARANCE_FIELDS) delete base[key]
  return base
}

function assertCourse(environment, fixture) {
  const { source, candidate, summary } = fixture
  const { SCENERY_KINDS_BY_ENVIRONMENT, parseTrackImport } = catalogs
  const imported = parseTrackImport(JSON.stringify(candidate))
  assert.ok(imported.ok, imported.message)
  assert.equal(imported.track.environmentId, environment)
  assert.deepEqual(imported.track.scenery.map(prop => prop.kind), SCENERY_KINDS_BY_ENVIRONMENT[environment])
  assert.deepEqual(new Set(Object.keys(summary.roadSurfaces)), new Set(['street', 'dirt', 'ice']))
  assert.ok(summary.shorelineCells > 0)
  assert.deepEqual(Object.keys(summary.terraces), ['1', '2'])
  assert.deepEqual(withoutAppearance(candidate.track), source.track)
  return imported.track
}

function assertBrushCoverage(environment, { recipe, summary }, track) {
  const materials = catalogs.textureMaterialsForEnvironment(environment).map(item => item.id)
  const kinds = catalogs.zoneKindsForEnvironment(environment)
  const activePaint = catalogs.activeTexturePaint(track)
  const activeZones = catalogs.activeSceneryZones(track)
  assert.deepEqual(recipe.paint.map(stroke => stroke.material), materials)
  assert.deepEqual([...new Set(recipe.zones.map(stroke => stroke.kind))], kinds)
  assert.equal(summary.textureChunks, activePaint.length)
  assert.equal(summary.zoneCells, activeZones.length)
  assert.deepEqual(Object.keys(summary.textureSamplesByMaterial), materials.map(String))
  assert.ok(summary.textureSeamRows > 0)
  assert.ok(summary.textureMixedSeamRows > 0)
  assert.deepEqual(new Set(Object.keys(summary.placementsByKind)), new Set(kinds))
  assert.ok(summary.placementsByFeature.crowd > 0)
}

for (const environment of ['grass', 'cityscape', 'desert']) {
  test(`${environment} fixture uses every authored brush and produces matching signed placement windows`, async () => {
    const fixture = await environmentCourse(server, environment)
    const imported = assertCourse(environment, fixture)
    assert.deepEqual(fixture, await environmentCourse(server, environment))
    assertBrushCoverage(environment, fixture, imported)
    if (environment === 'grass') {
      assert.ok(Object.hasOwn(fixture.candidate.track, 'texturePaint'))
      assert.ok(Object.hasOwn(fixture.candidate.track, 'sceneryZones'))
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'cityscapeAppearance'))
      assert.ok(fixture.summary.placementsByFeature.reeds > 0)
      assert.ok(fixture.summary.placementsByFeature.lilies > 0)
    } else if (environment === 'cityscape') {
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'texturePaint'))
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'sceneryZones'))
      assert.ok(Object.hasOwn(fixture.candidate.track, 'cityscapeAppearance'))
      assert.ok(fixture.summary.placementsByFeature['city-marina'] > 0)
      assert.ok(fixture.summary.placementsByFeature['city-festival'] > 0)
    } else {
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'texturePaint'))
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'sceneryZones'))
      assert.ok(!Object.hasOwn(fixture.candidate.track, 'cityscapeAppearance'))
      assert.ok(Object.hasOwn(fixture.candidate.track, 'desertAppearance'))
      for (const feature of ['mesa', 'palm', 'roadhouse', 'frontier', 'casino', 'hangar', 'paddock']) {
        assert.ok(fixture.summary.placementsByFeature[feature] > 0, feature)
      }
    }
  })
}

test('Kids’ Room fixture has all registered props and no brush layers', async () => {
  const fixture = await environmentCourse(server, 'kids-room')
  assertCourse('kids-room', fixture)
  assert.equal(fixture.candidate, fixture.source)
  assert.equal(fixture.recipe, null)
  assert.equal(fixture.summary.textureChunks, 0)
  assert.equal(fixture.summary.zoneCells, 0)
  assert.deepEqual(fixture.summary.placementsByKind, {})
})

test('rejects unknown environments including inherited object properties', async () => {
  for (const environment of ['unknown', '__proto__', 'constructor', 'toString']) {
    await assert.rejects(environmentCourse(server, environment), /unknown environment/i)
  }
})
