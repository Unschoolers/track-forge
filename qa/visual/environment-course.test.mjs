import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { environmentCourse } from './environment-course.mjs'

const APPEARANCE_FIELDS = {
  grass: ['texturePaint', 'sceneryZones'],
  cityscape: ['cityscapeAppearance'],
  desert: ['desertAppearance'],
  'kids-room': ['kidsRoomAppearance'],
}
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
  for (const key of Object.values(APPEARANCE_FIELDS).flat()) delete base[key]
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
  assert.deepEqual(Object.values(APPEARANCE_FIELDS).flat().filter(key => Object.hasOwn(candidate.track, key)),
    APPEARANCE_FIELDS[environment])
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
  if (environment === 'kids-room') {
    assert.equal(summary.placementsByFeature.crowd, undefined)
    assert.ok(summary.placementsByFeature['kids-teddy'] > 0)
  } else assert.ok(summary.placementsByFeature.crowd > 0)
}

for (const environment of Object.keys(APPEARANCE_FIELDS)) {
  test(`${environment} fixture uses every authored brush and produces matching signed placement windows`, async () => {
    const fixture = await environmentCourse(server, environment)
    const imported = assertCourse(environment, fixture)
    assert.deepEqual(fixture, await environmentCourse(server, environment))
    assertBrushCoverage(environment, fixture, imported)
    if (environment === 'grass') {
      assert.ok(fixture.summary.placementsByFeature.reeds > 0)
      assert.ok(fixture.summary.placementsByFeature.lilies > 0)
    } else if (environment === 'kids-room') {
      const roomFeatures = [
        'wash-station', 'blanket-fort', 'brick-tower', 'art-pad', 'toy-depot', 'bed-frame', 'toy-stand',
        'kids-sock', 'kids-yarn', 'kids-bricks', 'kids-pillow',
      ]
      for (const feature of roomFeatures) {
        assert.ok(fixture.summary.placementsByFeature[feature] > 0, feature)
        assert.equal(fixture.summary.propsByKind[feature], undefined, feature)
      }
    } else if (environment === 'cityscape') {
      assert.ok(fixture.summary.placementsByFeature['city-marina'] > 0)
      assert.ok(fixture.summary.placementsByFeature['city-festival'] > 0)
    } else {
      for (const feature of ['mesa', 'palm', 'roadhouse', 'frontier', 'casino', 'hangar', 'paddock']) {
        assert.ok(fixture.summary.placementsByFeature[feature] > 0, feature)
      }
    }
  })
}

test('rejects unknown environments including inherited object properties', async () => {
  for (const environment of ['unknown', '__proto__', 'constructor', 'toString']) {
    await assert.rejects(environmentCourse(server, environment), /unknown environment/i)
  }
})
