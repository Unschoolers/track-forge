import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import { EditorSession } from '@/application/editor/editorSession'
import { RaceSession } from '@/application/race/raceSession'
import { selectReceivedChallenge } from '@/application/library/canonicalChallengeTrack'
import { challengeCourseLayout } from '@/application/library/challengeCourseIdentity'
import { parseReplayTrackImport, parseSharedTrackImport, parseTrackImport, type TrackImportResult } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { packTrack, TrackReceiver } from '@/application/multiplayer/trackTransfer'
import type { KeyValueStore } from '@/application/ports/storage'
import { createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import { zoneBrushForEnvironment } from '@/domain/editor/zoneBrush'
import { asTrackId, type CreatorGhostChallenge, type Track, type TrackId } from '@/domain/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { activeSceneryZones, activeTexturePaint, type EnvironmentAppearance } from '@/domain/track/environmentAppearance'
import { CITY_ZONE_KINDS, DESERT_ZONE_KINDS, KIDS_ZONE_KINDS, LEGACY_ZONE_CELLS, MAX_ZONE_CELLS, ZONE_CELL_SIZE, type ZoneCell, type ZoneKind } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { DEFAULT_TEXTURE_BRUSH, MAX_PAINT_CHUNKS, PAINT_SAMPLES, PAINT_TILE_SIZE, type GrassMaterial } from '@/domain/track/texturePaint'
import { decodeRaceTrack, decodeTrack } from '@/domain/track/trackCodec'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { DEFAULT_PREFERENCES } from '@/infrastructure/storage/preferencesRepository'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { EditorInputController } from '@/phaser/input/editorInput'
import { requireFixture } from '../fixtures/requireFixture'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'
import { splitStage } from '../fixtures/splitStage'

const cityTrack: Track = { ...requireFixture(decodeTrack(splitStage(), 1)), environmentId: 'cityscape' }
const kidsTrack: Track = { ...cityTrack, environmentId: 'kids-room' }
const meadow: ZoneCell = { x: 0, y: 0, seed: 0, density: 50, kind: 'forest' }
const cityZones: readonly ZoneCell[] = CITY_ZONE_KINDS.map((kind, x) => ({ x, y: 0, kind, seed: x, density: 50 }))
const desertZones: readonly ZoneCell[] = DESERT_ZONE_KINDS.map((kind, x) => ({ x, y: 1, kind, seed: x, density: 65 }))
const kidsZones: readonly ZoneCell[] = KIDS_ZONE_KINDS.map((kind, x) => ({ x, y: -1, kind, seed: x, density: 62 }))
const paintData = 'BPRZafhv'.padEnd(PAINT_SAMPLES, 'A')
const meadowPaint = [{ x: 0, y: 0, data: paintData }]
const cityPaint = [{ x: -1, y: 0, data: paintData }]
const desertPaint = [{ x: 0, y: 1, data: paintData }]
const kidsPaint = [{ x: 0, y: -1, data: paintData }]
const cityscapeAppearance = { texturePaint: cityPaint, sceneryZones: cityZones }
const desertAppearance = { texturePaint: desertPaint, sceneryZones: desertZones }
const kidsRoomAppearance = { texturePaint: kidsPaint, sceneryZones: kidsZones }
const appearance = { texturePaint: meadowPaint, sceneryZones: [meadow], cityscapeAppearance, desertAppearance, kidsRoomAppearance }
const decorated: Track = { ...kidsTrack, ...appearance }
const ghost: CreatorGhostChallenge = { car: 'red', laps: 1, time: 1, frames: [
  { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
  { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
] }

function importedTrack(result: TrackImportResult): Track {
  if (!result.ok) throw new Error(result.message)
  return result.track
}

function memoryStorage(): KeyValueStore {
  const values = new Map<string, string>()
  return {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  }
}

function repository() {
  const store = memoryStorage()
  return () => new BrowserTrackRepository(store)
}

function appearanceLayers({ texturePaint, sceneryZones, cityscapeAppearance, desertAppearance, kidsRoomAppearance }: Track) {
  return { texturePaint, sceneryZones, cityscapeAppearance, desertAppearance, kidsRoomAppearance }
}

function openApp(storage: KeyValueStore, nextId: TrackId) {
  const geometry = new TrackGeometryService()
  const scoreStore = new BrowserScoreRepository(storage)
  const raceSession = new RaceSession({ geometry, scoreStore, random: { next: () => 0.5 },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() } })
  const controller = new AppController({ geometry, scoreStore, raceSession, trackStore: new BrowserTrackRepository(storage),
    preferencesStore: { load: () => DEFAULT_PREFERENCES, save: () => true },
    createTrackId: () => nextId, now: () => 500, isOnline: () => false })
  onTestFinished(() => controller.destroy())
  return controller
}

function editorInput(controller: AppController) {
  const snapshot = () => controller.snapshot()
  return new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 },
    tool: () => snapshot().editorUi.tool,
    surface: () => snapshot().editorUi.surface,
    editor: () => snapshot().editor,
    textureBrush: () => snapshot().editorUi.textureBrush,
    zoneBrush: () => zoneBrushForEnvironment(snapshot().editorUi.zoneBrush, snapshot().editor.environmentId),
    dispatch: command => controller.dispatch({ type: 'editor', command }),
  })
}

interface ThemeStroke {
  readonly environmentId: TrackEnvironmentId
  readonly chunk: { readonly x: number; readonly y: number }
  readonly material: GrassMaterial
  readonly zoneKind: ZoneKind
}

const themeStrokes: readonly ThemeStroke[] = [
  { environmentId: 'grass', chunk: { x: 0, y: 0 }, material: 0, zoneKind: 'forest' },
  { environmentId: 'cityscape', chunk: { x: -1, y: 0 }, material: 1, zoneKind: 'city-park' },
  { environmentId: 'desert', chunk: { x: 0, y: -1 }, material: 2, zoneKind: 'desert-strip' },
  { environmentId: 'kids-room', chunk: { x: -1, y: -1 }, material: 1, zoneKind: 'kids-crafts' },
]

function selectTheme(controller: AppController, environmentId: TrackEnvironmentId) {
  controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId } })
  expect(controller.snapshot().editor.environmentId).toBe(environmentId)
}

function paintTheme(controller: AppController, input: EditorInputController, theme: ThemeStroke): Required<EnvironmentAppearance> {
  const { chunk, material, zoneKind } = theme
  const cellOffset = (PAINT_TILE_SIZE + ZONE_CELL_SIZE) / 2
  const start = { id: 1, x: chunk.x * PAINT_TILE_SIZE + cellOffset, y: chunk.y * PAINT_TILE_SIZE + cellOffset }
  const end = { ...start, x: start.x + ZONE_CELL_SIZE }
  const zoneBrush = { kind: zoneKind, radius: ZONE_CELL_SIZE / 2, density: 62, seed: 41 }
  controller.dispatch({ type: 'set-editor-texture', brush: { ...DEFAULT_TEXTURE_BRUSH, material, radius: ZONE_CELL_SIZE } })
  controller.dispatch({ type: 'set-editor-tool', tool: 'texture' })
  input.pointerDown(start)
  input.pointerUp(end)
  controller.dispatch({ type: 'set-editor-zone', brush: zoneBrush })
  controller.dispatch({ type: 'set-editor-tool', tool: 'zone' })
  input.pointerDown(start)
  input.pointerUp(end)

  const editor = controller.snapshot().editor
  const texturePaint = activeTexturePaint(editor)
  const sceneryZones = activeSceneryZones(editor)
  expect(texturePaint).toMatchObject([chunk])
  expect(texturePaint[0]?.data).toContain('Pfv'[material])
  const cell = { x: Math.floor(start.x / ZONE_CELL_SIZE), y: Math.floor(start.y / ZONE_CELL_SIZE), kind: zoneKind, density: zoneBrush.density, seed: zoneBrush.seed }
  expect(sceneryZones).toEqual([cell, { ...cell, x: cell.x + 1 }])
  return structuredClone({ texturePaint, sceneryZones })
}

type PaintedThemes = Partial<Record<TrackEnvironmentId, Required<EnvironmentAppearance>>>

function expectPaintedThemes(track: Track, themes: PaintedThemes) {
  expect(appearanceLayers(track)).toEqual({
    texturePaint: themes.grass?.texturePaint,
    sceneryZones: themes.grass?.sceneryZones,
    cityscapeAppearance: themes.cityscape,
    desertAppearance: themes.desert,
    kidsRoomAppearance: themes['kids-room'],
  })
}

function expectThemesInEditor(controller: AppController, themes: PaintedThemes) {
  for (const { environmentId } of themeStrokes) {
    selectTheme(controller, environmentId)
    const { currentTrack, editor } = controller.snapshot()
    expectPaintedThemes(requireFixture(currentTrack), themes)
    const { texturePaint, sceneryZones } = requireFixture(themes[environmentId])
    expect(activeTexturePaint(editor)).toEqual(texturePaint)
    expect(activeSceneryZones(editor)).toEqual(sceneryZones)
  }
}

describe('environment appearance persistence', () => {
  it('paints four distinct themes, switches between them, saves, reopens and imports all layers in the app', async () => {
    const storage = memoryStorage()
    const id = asTrackId('appearance-draft')
    const app = openApp(storage, id)
    app.dispatch({ type: 'start-track-draft' })
    const input = editorInput(app)
    const corner = { id: 1, x: -650, y: -650 }
    input.pointerDown(corner)
    for (const turn of [{ x: 650, y: -650 }, { x: 650, y: 650 }, { x: -650, y: 650 }]) input.pointerMove({ id: 1, ...turn })
    input.pointerUp(corner)
    expect(app.snapshot().editor.points.length).toBeGreaterThanOrEqual(4)

    const themes: PaintedThemes = {}
    for (const theme of themeStrokes) {
      selectTheme(app, theme.environmentId)
      expectPaintedThemes(requireFixture(app.snapshot().currentTrack), themes)
      themes[theme.environmentId] = paintTheme(app, input, theme)
      expectPaintedThemes(requireFixture(app.snapshot().currentTrack), themes)
    }
    expectThemesInEditor(app, themes)
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-new-track', name: 'Theme Brush Circuit', tags: [] })
    expect(app.snapshot().notice).toBe('Track saved.')
    expectPaintedThemes(requireFixture(app.snapshot().currentTrack), themes)

    const reopened = openApp(storage, id)
    reopened.dispatch({ type: 'open-track-library', purpose: 'edit' })
    reopened.dispatch({ type: 'select-track-for-edit', id })
    const reloadedTrack = requireFixture(reopened.snapshot().currentTrack)
    expect(reloadedTrack).toMatchObject({ id, name: 'Theme Brush Circuit', environmentId: 'kids-room' })
    expectPaintedThemes(reloadedTrack, themes)
    expectThemesInEditor(reopened, themes)

    const { content } = serializeTrack(reloadedTrack)
    const importStorage = memoryStorage()
    const importedId = asTrackId('appearance-import')
    const receiver = openApp(importStorage, importedId)
    await receiver.importIncomingTrack(content)
    const imported = requireFixture(receiver.snapshot().currentTrack)
    expect(imported).toMatchObject({ id: importedId, origin: 'imported', environmentId: 'kids-room' })
    expectPaintedThemes(imported, themes)
    expectPaintedThemes(requireFixture(new BrowserTrackRepository(importStorage).find(importedId)), themes)
  })

  it('stores isolated copies of all four layers on local save', () => {
    const open = repository()
    expect(open().save(decorated)).toBe(true)
    const reloaded = open()
    const first = requireFixture(reloaded.find(decorated.id))
    const second = requireFixture(reloaded.find(decorated.id))
    expect(appearanceLayers(first)).toEqual(appearance)
    for (const key of ['cityscapeAppearance', 'desertAppearance', 'kidsRoomAppearance'] as const) {
      expect(second[key]?.texturePaint?.[0]).not.toBe(first[key]?.texturePaint?.[0])
      expect(second[key]?.sceneryZones?.[0]).not.toBe(first[key]?.sceneryZones?.[0])
    }
  })

  it('keeps all four layers through local save, split storage, file export and Nearby transfer', async () => {
    const expandedRoom = { ...kidsRoomAppearance, sceneryZones: zoneLayer('kids-laundry', LEGACY_ZONE_CELLS + 1) }
    const expected = { ...appearance, environmentId: 'kids-room', kidsRoomAppearance: expandedRoom }
    const track = { ...decorated, kidsRoomAppearance: expandedRoom }
    const open = repository()
    expect(open().save(track)).toBe(true)
    expect(open().find(track.id)).toMatchObject(expected)
    const stored = encodeStoredCourse(track)
    expect(stored).toMatchObject({ roadLayout: { version: 1 }, kidsRoomAppearance: { sceneryZones: { version: 1 } } })
    expect(decodeTrack(stored, 1)).toMatchObject(expected)
    expect(importedTrack(parseTrackImport(serializeTrack(track).content))).toMatchObject(expected)
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(track)) received = await receiver.receive(Uint8Array.from(packet))
    expect(received).toMatchObject(expected)
  })

  it.each([cityTrack, kidsTrack])('restores signed $environmentId appearance for challenges and excludes cosmetic layers from replay', async course => {
    const track = { ...course, ...appearance }
    expect(courseIdentity(track)).toBe(courseIdentity(course))
    expect(challengeCourseLayout(track)).toBe(challengeCourseLayout(course))
    expect(decodeRaceTrack(track, 1)).toEqual(course)
    const signed = await serializeSignedTrack(track, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(signed, ghost, createTrackSigningKey)
    const shared = await parseSharedTrackImport(reply)
    expect(shared).toMatchObject({ signedSource: signed, signedChallengeSource: reply })
    const imported = importedTrack(shared)
    expect(imported.environmentId).toBe(course.environmentId)
    expect(appearanceLayers(imported)).toEqual(appearance)
    const origin = { owner: 'recipient', id: `1234567890123:${'0'.repeat(64)}` }
    const local = { ...course, kidsRoomAppearance: { texturePaint: meadowPaint } }
    const selected = selectReceivedChallenge(local, { ...imported, signedSource: signed }, origin)
    expect(selected).toMatchObject({ ...appearance, id: local.id, creatorChallenge: ghost })
    expect(local.kidsRoomAppearance).toEqual({ texturePaint: meadowPaint })
    const { cityscapeAppearance: _city, desertAppearance: _desert, kidsRoomAppearance: _room, ...legacy } = imported
    const projected = selectReceivedChallenge(decorated, { ...legacy, signedSource: signed }, origin)
    const replay = importedTrack(await parseReplayTrackImport(reply))
    for (const key of ['cityscapeAppearance', 'desertAppearance', 'kidsRoomAppearance']) {
      expect(projected).not.toHaveProperty(key)
      expect(replay).not.toHaveProperty(key)
    }
    expect(replay).not.toHaveProperty('sceneryZones')
    expect(replay).not.toHaveProperty('texturePaint')
  })

  it('rejects wrong-palette and over-budget inputs independently of the hidden layer and road', () => {
    expect(decodeTrack({
      ...decorated,
      sceneryZones: [cityZones[0], meadow],
      cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [meadow, ...cityZones] },
      kidsRoomAppearance: { texturePaint: kidsPaint, sceneryZones: [cityZones[0], meadow, ...kidsZones] },
    }, 1)).toEqual(decorated)
    const fullZones = Array.from({ length: MAX_ZONE_CELLS + 1 }, (_, x) => ({ ...cityZones[0], x }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: fullZones } }, 1)?.cityscapeAppearance).toEqual({ texturePaint: cityPaint })
    const fullPaint = Array.from({ length: MAX_PAINT_CHUNKS + 1 }, (_, x) => ({ x, y: 0, data: paintData }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: fullPaint, sceneryZones: cityZones } }, 1)?.cityscapeAppearance).toEqual({ sceneryZones: cityZones })
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { sceneryZones: [meadow] } }, 1)).not.toHaveProperty('cityscapeAppearance')
  })

  it('validates the Desert palette even when Kids’ Room is active', () => {
    const wrongPalette = [...cityZones.filter(zone => zone.kind !== 'spectators'), meadow]
    const layered = { ...decorated, desertAppearance: { ...desertAppearance, sceneryZones: [...wrongPalette, ...desertZones] } }
    expect(decodeTrack(layered, 1)).toEqual(decorated)
    expect(decodeTrack({ ...layered, desertAppearance: { sceneryZones: wrongPalette } }, 1)).not.toHaveProperty('desertAppearance')
  })

  it.each([
    { environmentId: 'cityscape', key: 'cityscapeAppearance', zones: cityZones, paint: cityPaint, hidden: { desertAppearance, kidsRoomAppearance } },
    { environmentId: 'desert', key: 'desertAppearance', zones: desertZones, paint: desertPaint, hidden: { cityscapeAppearance, kidsRoomAppearance } },
  ] as const)('marks $environmentId edits dirty and preserves the creator replay and hidden artwork', ({ environmentId, key, zones, paint, hidden }) => {
    const original: Track = { ...cityTrack, ...hidden, environmentId, sceneryZones: [meadow], texturePaint: meadowPaint, raceRevision: 42, creatorChallenge: ghost }
    const open = repository()
    const session = new EditorSession(open(), () => 100)
    let editor = createEditorState(original.points, original.trees, original.start, original.terrain, original)
    let track: Track = original
    const apply = (command: EditorCommand) => {
      const result = session.apply(editor, track, command)
      if ('rejection' in result) throw new Error(result.rejection)
      editor = result.editor
      track = result.track ?? track
      return track
    }
    apply({ type: 'set-scenery-zones', zones })
    expect(activeSceneryZones(track)).toEqual(zones)
    expect(session.isDirty(track, original)).toBe(true)
    expect(session.isDirty(apply({ type: 'undo' }), original)).toBe(false)
    apply({ type: 'redo' })
    apply({ type: 'set-texture-paint', paint })
    expect(activeTexturePaint(track)).toEqual(paint)
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expect(appearanceLayers(requireFixture(open().find(track.id)))).toEqual(appearance)
    expect(session.isDirty(track, open().find(track.id))).toBe(false)
    apply({ type: 'set-scenery-zones', zones: [] })
    expect(apply({ type: 'set-texture-paint', paint: [] })).not.toHaveProperty(key)
    expect(track).toMatchObject(hidden)
    expect(track.texturePaint).toBe(meadowPaint)
    expect(track.sceneryZones).toEqual([meadow])
  })

  it('switches among all four themes and saves Kids’ Room edits with hidden layers intact', () => {
    const open = repository()
    const session = new EditorSession(open(), () => 100)
    const original = { ...decorated, recoveryCheckpoints: [], raceRevision: 42, creatorChallenge: ghost }
    let editor = createEditorState(original.points, original.trees, original.start, original.terrain, original)
    let track: Track = original
    const apply = (command: EditorCommand) => {
      const result = session.apply(editor, track, command)
      if ('rejection' in result) throw new Error(result.rejection)
      editor = result.editor
      track = result.track ?? track
    }
    const themes = [
      { environmentId: 'grass', paint: meadowPaint, zones: [meadow] },
      { environmentId: 'cityscape', paint: cityPaint, zones: cityZones },
      { environmentId: 'desert', paint: desertPaint, zones: desertZones },
      { environmentId: 'kids-room', paint: kidsPaint, zones: kidsZones },
    ] as const
    for (const { environmentId, paint, zones } of themes) {
      apply({ type: 'set-environment', environmentId })
      expect(activeTexturePaint(track)).toEqual(paint)
      expect(activeSceneryZones(track)).toEqual(zones)
      expect(appearanceLayers(track)).toEqual(appearance)
    }
    expect(session.isDirty(track, original)).toBe(false)
    apply({ type: 'set-texture-paint', paint: [] })
    expect(activeTexturePaint(track)).toEqual([])
    expect(session.isDirty(track, original)).toBe(true)
    apply({ type: 'undo' })
    expect(session.isDirty(track, original)).toBe(false)
    apply({ type: 'redo' })
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expect(appearanceLayers(requireFixture(open().find(track.id)))).toEqual({ ...appearance, kidsRoomAppearance: { sceneryZones: kidsZones } })
  })
})
