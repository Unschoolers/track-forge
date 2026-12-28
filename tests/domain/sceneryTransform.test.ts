import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack, TRACK_EXPORT_FORMAT, TRACK_EXPORT_FORMAT_VERSION } from '@/domain/track/trackCodec'
import { describe, expect, it } from 'vitest'
import { applyEditorCommand, createEditorState, reduceEditor, type EditorCommand } from '@/domain/editor/editorState'
import { normalizeAuthoredSceneryTransform, normalizeSceneryTransform, SCENERY_FACINGS, SCENERY_VARIANTS, stepSceneryScale, scenerySquareContains, scenerySquareHalfExtent } from '@/domain/track/sceneryTransform'
import { normalizeSceneryProps, type SceneryProp } from '@/domain/track/trackEnvironment'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { parseReplayTrackImport, parseSharedTrackImport, parseTrackImport } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { serializeTrack } from '@/infrastructure/export/trackExport'

const legacyAppearanceTrack: Track = {
  ...createStarterTrack(asTrackId('scenery-appearance'), 1),
  environmentId: 'cityscape',
  trees: [{ x: 20, y: 25, rotation: 30, scale: 1.25, season: 'winter' }],
  scenery: [{ kind: 'city-house', x: 120, y: 180, rotation: 135, scale: 0.85 }],
}

const appearanceTrack: Track = {
  ...legacyAppearanceTrack,
  trees: legacyAppearanceTrack.trees.map(tree => ({ ...tree, variant: 2 })),
  scenery: legacyAppearanceTrack.scenery?.map(prop => ({ ...prop, variant: 4 })) ?? [],
}

describe('authored scenery transforms', () => {
  it('keeps legacy defaults, canonicalizes a full turn and rejects unsafe sizes', () => {
    expect(normalizeSceneryTransform({})).toEqual({})
    expect(normalizeSceneryTransform({ rotation: 360, scale: 1 })).toEqual({})
    expect(normalizeSceneryTransform({ scale: Infinity })).toBeUndefined()
    expect(normalizeSceneryTransform({ rotation: -1 })).toBeUndefined()
    expect(stepSceneryScale(1, 1)).toBe(1.05)
    expect(stepSceneryScale(1.5, 1)).toBe(1.5)
    expect(stepSceneryScale(0.5, -1)).toBe(0.5)
    expect(normalizeSceneryTransform({ scale: 0.49 })).toBeUndefined()
    expect(normalizeSceneryTransform({ scale: 1.51 })).toBeUndefined()
    expect(normalizeSceneryTransform({ scale: 0.5 })).toEqual({ scale: 0.5 })
    expect(normalizeSceneryTransform({ scale: 1.5 })).toEqual({ scale: 1.5 })
  })

  it('uses scaled, rotated square bounds and inverse rotation for hit testing', () => {
    const item = { rotation: 45, scale: 1.5 }
    expect(scenerySquareHalfExtent(10, item)).toBeCloseTo(15 * Math.SQRT2)
    expect(scenerySquareContains(10, item, 20, 0)).toBe(true)
    expect(scenerySquareContains(10, item, 15, 15)).toBe(false)
    expect(scenerySquareContains(10, item, 22, 0, 1)).toBe(true)
    expect(scenerySquareHalfExtent(10, { rotation: 90 })).toBeCloseTo(10)
  })

  it('stores a prop transform during normalization', () => {
    const prop = { kind: 'city-house', x: 12, y: 15, rotation: 135, scale: 1.15 }
    expect(normalizeSceneryProps([prop])).toEqual([prop])
  })

  it('round trips authored transformations and rejects invalid imported tree scale', () => {
    const track = { ...createStarterTrack(asTrackId('scenery-transform'), 1),
      environmentId: 'cityscape' as const,
      trees: [{ x: 0, y: 0 }, { x: 80, y: 80, rotation: 33, scale: 1.2 }],
      scenery: [{ kind: 'city-house' as const, x: 150, y: 150, rotation: 270, scale: 0.85 }],
    }
    const decoded = decodeTrack(JSON.parse(JSON.stringify(track)), 1)
    expect(decoded?.trees).toEqual(track.trees)
    expect(decoded?.scenery).toEqual(track.scenery)
    expect(decodeTrack({ ...track, trees: [{ x: 0, y: 0, scale: 500 }] }, 1)).toBeUndefined()
  })

  it('keeps seasons through track serialization, transforms and undo', () => {
    const track = { ...createStarterTrack(asTrackId('season'), 1), trees: [{ x: 0, y: 0, season: 'autumn' as const }] }
    expect(decodeTrack(JSON.parse(JSON.stringify(track)), 1)?.trees).toEqual(track.trees)
    expect(decodeTrack({ ...track, trees: [{ x: 0, y: 0, season: 'invalid' }] }, 1)).toBeUndefined()
    const original = createEditorState([], track.trees)
    const winter = reduceEditor(original, { type: 'set-tree-season', index: 0, season: 'winter' })
    expect(winter.trees[0]?.season).toBe('winter')
    const scaled = reduceEditor(winter, { type: 'transform-scenery', target: { type: 'tree', index: 0 }, transform: { scale: 1.25 } })
    expect(scaled.trees[0]).toEqual({ x: 0, y: 0, season: 'winter', scale: 1.25 })
    expect(reduceEditor(winter, { type: 'undo' }).trees).toEqual(original.trees)
    expect(reduceEditor(winter, { type: 'set-tree-season', index: 0, season: 'summer' }).trees).toEqual([{ x: 0, y: 0 }])
  })

  it('preserves tree transforms on move, undo, redo and reset', () => {
    const original = createEditorState([], [{ x: 0, y: 0 }])
    const changed = reduceEditor(original, { type: 'transform-scenery', target: { type: 'tree', index: 0 }, transform: { rotation: 135, scale: 1.15 } })
    expect(changed.trees[0]).toEqual({ x: 0, y: 0, rotation: 135, scale: 1.15 })
    const moved = reduceEditor(changed, { type: 'move-tree', index: 0, position: { x: 50, y: 50 } })
    expect(moved.trees[0]).toEqual({ x: 50, y: 50, rotation: 135, scale: 1.15 })
    expect(reduceEditor(moved, { type: 'undo' }).trees).toEqual(changed.trees)
    expect(reduceEditor(reduceEditor(moved, { type: 'undo' }), { type: 'redo' }).trees).toEqual(moved.trees)
    expect(reduceEditor(changed, { type: 'transform-scenery', target: { type: 'tree', index: 0 }, transform: {} }).trees).toEqual(original.trees)
  })
})

describe('authored scenery variants', () => {
  it('normalizes the supported variants and rejects invalid editor values', () => {
    expect(normalizeAuthoredSceneryTransform({ rotation: 360, scale: 1 })).toEqual({})
    for (const variant of SCENERY_VARIANTS) {
      expect(normalizeAuthoredSceneryTransform({ rotation: 360, scale: 1, variant })).toEqual({ variant })
    }
    for (const variant of [0, 5, 1.5, '2', null, NaN]) {
      expect(normalizeAuthoredSceneryTransform({ variant })).toBeUndefined()
    }
  })

  it('copies only coordinates when a move supplies extra fields', () => {
    const original = createEditorState([], appearanceTrack.trees, undefined, undefined, appearanceTrack)
    const position = { x: 400, y: 600, variant: 5, rotation: -10 }
    const tree = reduceEditor(original, { type: 'move-tree', index: 0, position })
    const both = reduceEditor(tree, { type: 'move-scenery-prop', index: 0, position })
    expect(both.trees[0]).toEqual({ ...original.trees[0], x: 400, y: 600 })
    expect(both.scenery[0]).toEqual({ ...original.scenery[0], x: 400, y: 600 })
  })

  it('keeps variants through moves and season edits and restores Random through undo and redo', () => {
    const original = createEditorState([], appearanceTrack.trees, undefined, undefined, appearanceTrack)
    const season = reduceEditor(original, { type: 'set-tree-season', index: 0, season: 'autumn' })
    const movedTree = reduceEditor(season, { type: 'move-tree', index: 0, position: { x: 40, y: 50 } })
    const movedProp = reduceEditor(movedTree, { type: 'move-scenery-prop', index: 0, position: { x: 130, y: 190 } })
    expect(movedProp.trees[0]).toEqual({ x: 40, y: 50, rotation: 30, scale: 1.25, season: 'autumn', variant: 2 })
    expect(movedProp.scenery[0]).toEqual({ kind: 'city-house', x: 130, y: 190, rotation: 135, scale: 0.85, variant: 4 })

    const changed = reduceEditor(movedProp, {
      type: 'transform-scenery', target: { type: 'prop', index: 0 }, transform: { rotation: 135, scale: 0.85, variant: 1 },
    })
    const auto = reduceEditor(changed, {
      type: 'transform-scenery', target: { type: 'prop', index: 0 }, transform: { rotation: 135, scale: 0.85 },
    })
    expect(changed.scenery[0]?.variant).toBe(1)
    expect(auto.scenery[0]).toEqual({ kind: 'city-house', x: 130, y: 190, rotation: 135, scale: 0.85 })
    const undone = reduceEditor(auto, { type: 'undo' })
    expect(undone.scenery).toEqual(changed.scenery)
    expect(reduceEditor(undone, { type: 'redo' }).scenery).toEqual(auto.scenery)
  })

  it('keeps the variants of surviving props aligned and treats malformed variants as Random', () => {
    const raw = {
      ...legacyAppearanceTrack,
      trees: [{ x: 20, y: 25, variant: null }],
      scenery: [
        { kind: 'city-house', x: 1, y: 1, scale: 500, variant: 3 },
        { kind: 'city-house', x: 30, y: 40, variant: 2 },
        { kind: 'city-trash-bin', x: 60, y: 70, variant: '4' },
      ],
    }
    const decoded = decodeTrack(raw, 1)
    expect(decoded?.trees).toEqual([{ x: 20, y: 25 }])
    expect(decoded?.scenery).toEqual([
      { kind: 'city-house', x: 30, y: 40, variant: 2 },
      { kind: 'city-trash-bin', x: 60, y: 70 },
    ])
  })

  it('restores variants when reopening stored or unsigned tracks with the same course identity', () => {
    const appearance = { trees: appearanceTrack.trees, scenery: appearanceTrack.scenery }
    expect(decodeTrack(JSON.parse(JSON.stringify(appearanceTrack)), 1)).toMatchObject(appearance)
    const { content } = serializeTrack(appearanceTrack)
    expect(JSON.parse(content)).toMatchObject({ formatVersion: 1 })
    expect(parseTrackImport(content)).toMatchObject({ ok: true, track: appearance })
    expect(courseIdentity(appearanceTrack)).toBe(courseIdentity(legacyAppearanceTrack))
  })

  it('preserves signed appearance for players and leaves replay data unchanged', async () => {
    const content = await serializeSignedTrack(appearanceTrack, createTrackSigningKey)
    expect(JSON.parse(content)).toMatchObject({ formatVersion: 2 })
    await expect(parseSharedTrackImport(content)).resolves.toMatchObject({
      ok: true, signedSource: content,
      track: { trees: appearanceTrack.trees, scenery: appearanceTrack.scenery },
    })
    const replay = await parseReplayTrackImport(content)
    expect(replay).toMatchObject({ ok: true })
    if (!replay.ok) throw new Error(replay.message)
    expect(replay.track.trees).toEqual(legacyAppearanceTrack.trees)
    expect(replay.track.scenery).toEqual(legacyAppearanceTrack.scenery)
  })
})

describe('authored prop facing', () => {
  const environments = [
    { environmentId: 'cityscape', kinds: ['city-house', 'city-building', 'city-bus-stop', 'city-trash-bin'] },
    { environmentId: 'kids-room', kinds: ['kids-teddy', 'kids-dinosaur', 'kids-blocks'] },
  ] as const
  const directionalProps = environments.flatMap(({ environmentId, kinds }) => kinds.map(kind => ({ environmentId, kind })))
  const transform = { rotation: 135, scale: 0.85, variant: 4 } as const
  const baseProp = { x: 130, y: 190, ...transform }
  const book = { kind: 'kids-book', x: 230, y: 270 } as const

  it('accepts each direction and rejects malformed editor values', () => {
    for (const facing of SCENERY_FACINGS) {
      expect(normalizeAuthoredSceneryTransform({ facing }, 'kids-teddy')).toEqual({ facing })
    }
    for (const facing of ['random', 'North', '', 90, null]) {
      expect(normalizeAuthoredSceneryTransform({ facing }, 'kids-teddy')).toBeUndefined()
    }
    expect(normalizeAuthoredSceneryTransform({}, 'kids-teddy')).toEqual({})
  })

  it('rejects facing on trees and unsupported props for add and transform commands', () => {
    const state = createEditorState([], [{ x: 110, y: 120 }], undefined, undefined, {
      environmentId: 'kids-room', scenery: [book],
    })
    const commands: readonly EditorCommand[] = [
      { type: 'add-tree', tree: { x: 100, y: 125, facing: 'north' } },
      { type: 'add-scenery-prop', prop: { ...book, facing: 'east' } },
      { type: 'transform-scenery', target: { type: 'tree', index: 0 }, transform: { facing: 'west' } },
      { type: 'transform-scenery', target: { type: 'prop', index: 0 }, transform: { facing: 'south' } },
    ]
    for (const command of commands) {
      const result = applyEditorCommand(state, command)
      expect(result.state).toBe(state)
      expect(result.rejection?.message).toContain('facing')
    }
  })

  it.each(directionalProps)('keeps $kind facing through placement, movement and history', ({ kind, environmentId }) => {
    const prop = { ...baseProp, kind }
    const state = createEditorState([], [], undefined, undefined, { environmentId })
    const placed = reduceEditor(state, { type: 'add-scenery-prop', prop: { ...prop, facing: 'south' } })
    expect(placed.scenery).toEqual([{ ...prop, facing: 'south' }])
    const position = { x: 170, y: 210, facing: 'east' }
    const moved = reduceEditor(placed, { type: 'move-scenery-prop', index: 0, position })
    const location = { ...prop, x: position.x, y: position.y }
    expect(moved.scenery).toEqual([{ ...location, facing: 'south' }])

    const target = { type: 'prop', index: 0 } as const
    let faced = moved
    for (const facing of SCENERY_FACINGS) {
      const command = { type: 'transform-scenery', target, transform: { ...transform, facing } } as const
      faced = reduceEditor(faced, command)
      expect(faced.scenery).toEqual([{ ...location, facing }])
      expect(reduceEditor(faced, command)).toBe(faced)
    }
    const automatic = reduceEditor(faced, { type: 'transform-scenery', target, transform })
    expect(automatic.scenery).toEqual([location])
    const undone = reduceEditor(automatic, { type: 'undo' })
    expect(undone.scenery).toEqual(faced.scenery)
    expect(reduceEditor(undone, { type: 'redo' }).scenery).toEqual(automatic.scenery)
  })

  it('ignores malformed facing and keeps appearance aligned after dropping invalid private props', () => {
    const toy = { ...baseProp, kind: 'kids-dinosaur' } as const
    const raw = {
      ...legacyAppearanceTrack,
      environmentId: 'kids-room',
      trees: [{ x: 20, y: 25, facing: 'north', variant: 1 }],
      scenery: [
        { ...toy, x: 5, scale: 500, facing: 'west' },
        { ...toy, facing: 'south' },
        { ...toy, x: 150, facing: 'invalid' },
        { ...book, facing: 'east' },
      ],
    }
    const decoded = decodeTrack(raw, 1)
    expect(decoded?.trees).toEqual([{ x: 20, y: 25, variant: 1 }])
    expect(decoded?.scenery).toEqual([{ ...toy, facing: 'south' }, { ...toy, x: 150 }, book])
    const imported = parseTrackImport(JSON.stringify({
      format: TRACK_EXPORT_FORMAT, formatVersion: TRACK_EXPORT_FORMAT_VERSION,
      track: { ...raw, scenery: raw.scenery.slice(1) },
    }))
    expect(imported.ok && imported.track.trees).toEqual(decoded?.trees)
    expect(imported.ok && imported.track.scenery).toEqual(decoded?.scenery)
  })

  it.each(environments)('round trips all four directions on every $environmentId prop with facing', async ({ environmentId, kinds }) => {
    const scenery: readonly SceneryProp[] = kinds.flatMap((kind, index) => {
      const prop = { ...baseProp, kind, x: baseProp.x + index * 100 }
      return [prop, ...SCENERY_FACINGS.map((facing, step) => ({ ...prop, x: prop.x + (step + 1) * 10, facing }))]
    })
    const track = { ...legacyAppearanceTrack, environmentId, recoveryCheckpoints: [0.5], scenery }
    const originalScenery = scenery.map(({ facing: _facing, ...prop }) => prop)
    expect(decodeTrack(JSON.parse(JSON.stringify(track)), 1)?.scenery).toEqual(scenery)
    const { content } = serializeTrack(track)
    const imported = parseTrackImport(content)
    expect(imported.ok && imported.track.scenery).toEqual(scenery)
    const signed = await serializeSignedTrack(track, createTrackSigningKey)
    const verified = await parseSharedTrackImport(signed)
    expect(verified.ok && verified.track.scenery).toEqual(scenery)
    await expect(parseSharedTrackImport(signed.replace('"facing":"south"', '"facing":"east"'))).resolves.toMatchObject({ ok: false })
    const replayed = await parseReplayTrackImport(signed)
    expect(replayed.ok && replayed.track.scenery).toEqual(originalScenery.map(({ variant: _variant, ...prop }) => prop))
    expect(courseIdentity(track)).toBe(courseIdentity({ ...track, scenery: originalScenery }))
  })
})
