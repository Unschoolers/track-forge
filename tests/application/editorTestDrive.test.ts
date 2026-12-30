import { requireFixture } from '../fixtures/requireFixture'
import type { PlaygroundRun } from '@/domain/playground/model'
import type { ArcadeCard } from '@/domain/playground/arcade'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { handleAndroidBack } from '@/application/androidBackNavigation'
import { AppController } from '@/application/appController'
import type { Preferences, TrackStore } from '@/application/ports/storage'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { editorTestDriveSpawn, prepareEditorTestDrive, previewStep } from '@/application/race/editorTestDrive'
import { bindDetonation } from '@/application/playground/detonation'
import { RaceSession, type RaceResult } from '@/application/race/raceSession'
import { asTrackId, type Track, type TrackPoint } from '@/domain/model'
import { starterLevel } from '@/domain/playground/levels'
import { newQuestLedger } from '@/domain/progression/quests'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { stepRace } from '@/domain/race/raceEngine'
import { recoverRacePlayer } from '@/domain/race/raceRecovery'
import type { DriverInput } from '@/domain/race/raceState'
import { tangentAt } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { splitAnchorAtSample } from '@/domain/track/roadSplits'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'

const circuit: Track = { ...createStarterTrack(asTrackId('existing'), 1), lighting: 'night', start: { ratio: 0.4, reversed: true } }
const preference: Preferences = {
  car: 'red', difficulty: 'hard', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
}
const input: DriverInput = { steering: 0, throttle: 1, braking: false }
const parkedInput: DriverInput = { steering: 0, throttle: 0, braking: false }

function shortFuseLevel() {
  const level = starterLevel('time-bomb', 'grass')
  if (level.rules.kind !== 'time-bomb') throw new Error('Missing Time Bomb starter rules.')
  return { ...level, rules: { ...level.rules, seconds: 5 } }
}

function timeOutPreview(race: RaceSession, game: PlaygroundRun): void {
  for (let frame = 0; frame < 80 && !game.read().outcome; frame += 1) race.advance(0.125, parkedInput)
  expect(game.read().outcome).toBe('timeout')
}

function createFixture(playgroundAuthor = true) {
  const account: CloudAccount = { userId: 'driver', accountKind: 'registered', ...(playgroundAuthor ? { ownerPremium: true as const } : {}), progress: {
    driverProgress: { totalXp: 0, mastery: {} }, ledger: newQuestLedger(0),
    equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
  } }
  const accountResponse = () => Promise.resolve(account)
  const cloud = {
    snapshot: () => account, signIn: accountResponse, refresh: accountResponse, initialize: accountResponse,
    claim: accountResponse, equipOutfit: accountResponse, paint: accountResponse, signOut: () => Promise.resolve(),
    startCareerRace: vi.fn(), finishCareerRace: vi.fn(), recordActivity: vi.fn(),
  } satisfies CloudProgressPort
  const trackStore = {
    list: () => [circuit], find: (id) => id === circuit.id ? circuit : undefined, save: vi.fn(() => true), remove: vi.fn(() => true),
  } satisfies TrackStore
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghosts = { load: vi.fn(() => null), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const feedback = { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() }
  const storage = { get: () => null, set: vi.fn(() => true), remove: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const saveLastRace = vi.fn(() => true)
  const savePreferences = vi.fn(() => true)
  const geometry = new TrackGeometryService()
  const race = new RaceSession({ geometry, scoreStore: scores, ghostStore: ghosts, drivingTicks, flushDrivingTime, feedback,
    random: { next: () => 0.5 } })
  const controller = new AppController({ geometry, trackStore, scoreStore: scores, raceSession: race, cloudProgress: cloud,
    cloudActivityQueue: new CloudActivityQueue(storage), careerDiagnosticStorage: storage, isOnline: () => true,
    preferencesStore: { load: () => preference, save: savePreferences }, lastRaceStore: { save: saveLastRace, load: () => null },
    createTrackId: () => asTrackId('draft'), now: () => 1000 })
  controller.setCloudForeground(false)
  onTestFinished(() => controller.destroy())
  const writes = [trackStore.save, scores.record, ghosts.record, drivingTicks, flushDrivingTime, saveLastRace, savePreferences,
    cloud.startCareerRace, cloud.finishCareerRace, cloud.recordActivity, storage.set, storage.remove]
  return { controller, race, geometry, trackStore, writes, ghosts }
}

function drawStraightDraft(controller: AppController): void {
  controller.dispatch({ type: 'start-track-draft' })
  for (const x of [0, 245, 490]) {
    controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x, y: 0, surface: 'street' } } })
  }
}

describe('editor test drive', () => {
  it('reviews an open draft and returns without writing or replacing any draft state', () => {
    const { controller, writes } = createFixture()
    drawStraightDraft(controller)
    const before = controller.snapshot()
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'open-editor-menu', section: 'review' })
    expect(controller.snapshot().overlay).toEqual({ type: 'editor-menu', section: 'review' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().editor).toBe(before.editor)
    expect(controller.snapshot().currentTrack).toBe(before.currentTrack)
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('drives an unnamed open draft as a temporary sprint without writing a finish or changing the draft', () => {
    const { controller, race, trackStore, writes, ghosts } = createFixture()
    drawStraightDraft(controller)
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 100, y: 120 } } })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 200, y: 120 } } })
    controller.dispatch({ type: 'editor', command: { type: 'undo' } })
    controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
    controller.dispatch({ type: 'select-editor-scenery', target: { type: 'tree', index: 0 } })
    const before = controller.snapshot()
    expect(before.editorUi.selectedScenery).toEqual({ type: 'tree', index: 0 })
    const finishes: RaceResult[] = []
    race.subscribe(({ result }) => { if (result) finishes.push(result) })

    controller.dispatch({ type: 'test-drive-editor' })
    const launched = race.snapshot()
    expect(controller.snapshot()).toMatchObject({ mode: 'race', overlay: { type: 'none' }, editorTestDrive: true })
    expect(controller.snapshot().currentTrack).toBe(launched.track)
    expect(launched.track).toMatchObject({ name: 'Untitled track', routeKind: 'point-to-point', recoveryCheckpoints: [expect.any(Number)] })
    expect(launched.track?.points).toBe(before.currentTrack?.points)
    expect(launched.setup).toMatchObject({ car: 'red', mode: 'time-trial', laps: 1, editorTestDrive: true })
    expect(launched.state).toMatchObject({ countdown: 1, vehicles: [expect.objectContaining({ player: true })], timingGates: [expect.any(Number)] })
    expect(race.diagnosticsReport()).toBeNull()

    race.setStartGate(() => true)
    race.advance(0.5, input)
    expect(race.snapshot().state).toMatchObject({ phase: 'countdown', tick: 0 })
    for (let frame = 0; frame < 160 && race.snapshot().state; frame += 1) race.advance(0.125, input)
    expect(finishes).toEqual([expect.objectContaining({ outcome: 'finished', playerTime: expect.any(Number),
      practiceOnly: true, newRecord: false, highScores: [] })])
    expect(race.snapshot().state).toBeNull()
    const returned = controller.snapshot()
    expect(returned).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, notice: expect.stringContaining('Test drive complete') })
    expect(returned.currentTrack).toBe(before.currentTrack)
    expect(returned.editor).toBe(before.editor)
    expect(returned.editorUi).toBe(before.editorUi)
    expect(trackStore.find(asTrackId('draft'))).toBeUndefined()
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()

    controller.dispatch({ type: 'editor', command: { type: 'redo' } })
    expect(controller.snapshot().editor.trees).toHaveLength(before.editor.trees.length + 1)
    expect(controller.snapshot().notice).toBeNull()
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'first-save' })
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it('keeps the authored circuit start and gates through restart and restores the draft on Android Back', () => {
    const { controller, race, writes } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 700, y: 900 } } })
    const edited = controller.snapshot()
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'test-drive-editor' })
    const firstRun = race.snapshot()
    expect(firstRun.track).toBe(edited.currentTrack)
    expect(firstRun.setup).toMatchObject({ lighting: 'night', laps: 1, mode: 'time-trial' })
    expect(firstRun.state).toMatchObject({ reversed: true, path: { closed: true } })
    expect(firstRun.state?.timingGates).toHaveLength(3)

    controller.dispatch({ type: 'pause-race' })
    expect(controller.snapshot()).toMatchObject({ paused: true, overlay: { type: 'pause' } })
    controller.dispatch({ type: 'restart-race' })
    expect(race.snapshot().runId).not.toBe(firstRun.runId)
    expect(race.snapshot().track).toBe(firstRun.track)
    expect(controller.snapshot()).toMatchObject({ paused: false, overlay: { type: 'none' } })
    controller.dispatch({ type: 'start-race' })
    controller.dispatch({ type: 'open-cup' })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true, overlay: { type: 'none' } })

    controller.dispatch({ type: 'pause-race' })
    expect(handleAndroidBack(controller.snapshot(), command => controller.dispatch(command))).toBe(true)
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, editorTestDrive: undefined, paused: false })
    expect(controller.snapshot().currentTrack).toBe(edited.currentTrack)
    expect(race.snapshot().track).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('starts a sprint at the selected sample, recovers there, then finishes after a restart', () => {
    const { controller, race, geometry, writes } = createFixture()
    drawStraightDraft(controller)
    controller.dispatch({ type: 'editor', command: { type: 'toggle-recovery-checkpoint', ratio: 0.12 } })
    const draft = controller.snapshot().currentTrack
    if (!draft) throw new Error('Missing sprint draft fixture.')
    const { path } = geometry.get(draft)
    const spawn = editorTestDriveSpawn(geometry.get(draft), 32)
    if (!spawn) throw new Error('Missing sprint spawn fixture.')
    const { index, ...position } = spawn
    const finishes: RaceResult[] = []
    race.subscribe(({ result }) => { if (result) finishes.push(result) })

    controller.dispatch({ type: 'test-drive-editor', startIndex: index })
    const { state, track, telemetry } = race.snapshot()
    if (!state || !track) throw new Error('Selected sprint preview did not start.')
    expect(state.path.points).toEqual(path.points)
    expect(state.startPathIndex).toBe(0)
    expect(state.vehicles[0]).toMatchObject({ ...position, pathIndex: index, lastRoadContactIndex: index })
    expect(telemetry.routeProgress).toBe(0)
    expect(track.recoveryCheckpoints).toEqual([0.12, expect.any(Number)])
    expect(state.recoveryCheckpoints).toHaveLength(2)
    expect(state.timingGates).toHaveLength(1)
    expect(state.timingGates?.[0]).toBeGreaterThan(index)

    race.advance(1, input)
    race.resetPlayer()
    expect(race.snapshot()).toMatchObject({ playerRecovered: true, state: { vehicles: [expect.objectContaining({ pathIndex: index })] } })
    controller.dispatch({ type: 'restart-race' })
    expect(race.snapshot()).toMatchObject({ setup: { editorTestDriveStartIndex: index }, telemetry: { routeProgress: 0 } })
    expect(race.snapshot().state?.vehicles[0]).toMatchObject(position)

    race.advance(1.25, input)
    expect(race.snapshot().telemetry.routeProgress).toBeGreaterThan(0)
    for (let frame = 0; frame < 160 && race.snapshot().state; frame += 1) race.advance(0.125, input)
    expect(finishes).toEqual([expect.objectContaining({ outcome: 'finished', finishGate: 2,
      splits: [expect.objectContaining({ gate: 1 }), expect.objectContaining({ gate: 2 })] })])
    expect(controller.snapshot().currentTrack).toBe(draft)
    expect(draft.recoveryCheckpoints).toEqual([0.12])
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('keeps missed-gate recovery inside the sprint when the drop is just before an authored checkpoint', () => {
    const { controller, race, geometry } = createFixture()
    drawStraightDraft(controller)
    controller.dispatch({ type: 'editor', command: { type: 'toggle-recovery-checkpoint', ratio: 0.5 } })
    const draft = controller.snapshot().currentTrack
    if (!draft) throw new Error('Missing sprint draft fixture.')
    const { path } = geometry.get(draft)
    const [nearbyGate] = resolveRecoveryCheckpoints(path, draft.recoveryCheckpoints)
    if (nearbyGate === undefined) throw new Error('Missing authored checkpoint fixture.')
    const startIndex = nearbyGate - 1

    controller.dispatch({ type: 'test-drive-editor', startIndex })
    race.advance(1, { ...input, throttle: 0 })
    const { state, track } = race.snapshot()
    const gate = state?.timingGates?.[0]
    if (!state || !gate || !track) throw new Error('Missing sprint timing gate.')
    expect(state.timingGates).toEqual([expect.any(Number)])
    expect(gate).toBeGreaterThan(nearbyGate)
    expect(track.recoveryCheckpoints).toEqual([0.5, expect.any(Number)])
    const position = state.path.points[gate]
    if (!position) throw new Error('Missing sprint timing gate position.')

    const recovered = recoverRacePlayer({ ...state, missedCheckpoint: { gate: 1, position, remainingSeconds: 1 } })
    expect(recovered.vehicles[0]?.pathIndex).toBeGreaterThanOrEqual(startIndex)
    expect(recovered.vehicles[0]?.pathIndex).toBeLessThan(gate)
    expect(draft.recoveryCheckpoints).toEqual([0.5])
  })

  it('starts a reversed circuit at the selected sample and puts the finish on the same stripe', () => {
    const { controller, race, geometry } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    const authored = geometry.get(circuit)
    const index = 85
    const spawn = editorTestDriveSpawn(authored, index)
    if (!spawn) throw new Error('Missing circuit spawn fixture.')
    const forward = tangentAt(authored.path, index)
    expect(Math.cos(spawn.angle)).toBeCloseTo(-forward.x)
    expect(Math.sin(spawn.angle)).toBeCloseTo(-forward.y)
    const checkpoints = resolveRecoveryCheckpoints(authored.path, circuit.recoveryCheckpoints)
    const samples = authored.path.points.length
    const gateOrder = (gate: number) => (index - gate + samples) % samples

    controller.dispatch({ type: 'test-drive-editor', startIndex: index })
    const launched = race.snapshot()
    if (!launched.state) throw new Error('Selected circuit preview did not start.')
    expect(launched.state.path.points).toEqual(authored.path.points)
    expect(launched.state).toMatchObject({ startPathIndex: index, reversed: true })
    expect(launched.state.vehicles[0]).toMatchObject({ x: spawn.x, y: spawn.y, angle: spawn.angle, pathIndex: index })
    expect(launched.state.timingGates).toEqual([...checkpoints].sort((left, right) => gateOrder(left) - gateOrder(right)))
    expect(pendingTimingGateIndex(launched.state, finishGateNumber(launched.state))).toBe(index)
    expect(launched.telemetry.routeProgress).toBe(0)
    race.advance(1.25, input)
    expect(race.snapshot().telemetry.routeProgress).toBeGreaterThan(0)
    controller.dispatch({ type: 'exit-editor-test-drive' })
    expect(controller.snapshot().currentTrack).toBe(circuit)
  })

  it('adds a temporary checkpoint outside both arms of a sprint split', () => {
    const geometry = new TrackGeometryService()
    const draft: Track = {
      ...circuit, routeKind: 'point-to-point', recoveryCheckpoints: [],
      points: [{ id: 'straight', x: 0, y: 0, surface: 'street' }, { id: 'finish', x: 1200, y: 0, surface: 'street' }],
      splits: [{
        id: 'bypass', entry: { sectionId: 'straight', fraction: 0.2 }, exit: { sectionId: 'straight', fraction: 0.7 },
        interior: [{ x: 440, y: -100, surface: 'dirt' }, { x: 620, y: -100, surface: 'dirt' }],
      }],
    }
    const { path } = geometry.get(draft)
    const split = path.splits?.[0]
    if (!split) throw new Error('Missing sprint split fixture.')

    const prepared = prepareEditorTestDrive(draft, preference, geometry)
    if ('error' in prepared) throw new Error(prepared.error)
    const gates = resolveRecoveryCheckpoints(path, prepared.track.recoveryCheckpoints)
    expect(gates).toHaveLength(1)
    expect(gates[0]).toBeGreaterThan(split.exitIndex)
    expect(prepared.track.splits).toBe(draft.splits)
    expect(draft.recoveryCheckpoints).toEqual([])
  })

  it('rejects a closed-circuit drop on the main road inside a split before showing the marker', () => {
    const geometry = new TrackGeometryService()
    const points: TrackPoint[] = Array.from({ length: 20 }, (_, index) => {
      const angle = index * 2 * Math.PI / 19
      return { id: `p-${index}`, x: 330 * Math.cos(angle), y: 330 * Math.sin(angle), surface: 'street' }
    })
    const draft = { ...circuit, points }
    const { path } = geometry.get(draft)
    const entry = splitAnchorAtSample(path, 12)
    const exit = splitAnchorAtSample(path, 69)
    const middle = path.points[40]
    if (!entry || !exit || !middle) throw new Error('Missing circuit split fixture.')
    const withSplit: Track = { ...draft, splits: [{ id: 'bypass', entry, exit,
      interior: [{ x: middle.x * 1.35, y: middle.y * 1.35, surface: 'street' }] }] }
    const compiled = geometry.get(withSplit)
    expect(validateTrack(withSplit, compiled.path.totalLength, compiled.path).ready).toBe(true)
    expect(editorTestDriveSpawn(compiled, 11)?.index).toBe(11)
    for (const index of [12, 45, 69]) {
      expect(editorTestDriveSpawn(compiled, index)).toBeNull()
      expect(prepareEditorTestDrive(withSplit, preference, geometry, index)).toEqual({
        error: 'Choose a safe stretch of road with room to drive.',
      })
    }
  })

  it('waits until an active editor gesture finishes before launching a test drive', () => {
    const { controller, race } = createFixture()
    drawStraightDraft(controller)
    controller.dispatch({ type: 'editor', command: { type: 'begin-gesture' } })
    controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x: 755, y: 0, surface: 'street' } } })
    const drawing = controller.snapshot()
    expect(drawing.editor.gestureStart).not.toBeNull()

    controller.dispatch({ type: 'test-drive-editor' })
    expect(controller.snapshot()).toBe(drawing)
    expect(race.snapshot().state).toBeNull()

    controller.dispatch({ type: 'editor', command: { type: 'end-gesture' } })
    const drawn = controller.snapshot()
    controller.dispatch({ type: 'test-drive-editor' })
    expect(controller.snapshot().editorTestDrive).toBe(true)
    controller.dispatch({ type: 'exit-editor-test-drive' })
    expect(controller.snapshot().editor).toBe(drawn.editor)
  })

  it('rejects malformed start indices and selections without enough road ahead', () => {
    const { controller, race, geometry } = createFixture()
    drawStraightDraft(controller)
    const draft = controller.snapshot().currentTrack
    if (!draft) throw new Error('Missing draft fixture.')
    const compiled = geometry.get(draft)
    const last = compiled.path.points.length - 1
    for (const startIndex of [-1, last + 1, 1.5, Number.NaN, last - 2]) {
      expect(editorTestDriveSpawn(compiled, startIndex)).toBeNull()
      controller.dispatch({ type: 'test-drive-editor', startIndex })
      expect(controller.snapshot()).toMatchObject({ mode: 'editor', notice: 'Choose a safe stretch of road with room to drive.' })
      expect(controller.snapshot().currentTrack).toBe(draft)
      expect(race.snapshot().state).toBeNull()
    }
  })

  it('rejects a water sample even with enough road ahead', () => {
    const { controller, race, geometry } = createFixture()
    drawStraightDraft(controller)
    controller.dispatch({ type: 'editor', command: { type: 'paint-terrain', kind: 'water', cells: [{ column: 2, row: 0 }] } })
    const draft = controller.snapshot().currentTrack
    if (!draft) throw new Error('Missing water fixture.')
    const compiled = geometry.get(draft)
    const startIndex = compiled.path.points.findIndex((point, index) => compiled.path.roadSurface.at(index, point).material === 'water')
    expect(startIndex).toBeGreaterThanOrEqual(0)
    expect(editorTestDriveSpawn(compiled, startIndex)).toBeNull()
    controller.dispatch({ type: 'test-drive-editor', startIndex })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', notice: 'Choose a safe stretch of road with room to drive.' })
    expect(race.snapshot().state).toBeNull()
  })

  it('keeps the editor open with actionable feedback for an empty or too-short draft', () => {
    const { controller, race, writes } = createFixture()
    controller.dispatch({ type: 'start-track-draft' })
    controller.dispatch({ type: 'test-drive-editor' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', notice: 'Add more road to complete the route' })
    for (const x of [0, 150]) {
      controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x, y: 0, surface: 'street' } } })
    }
    const incomplete = controller.snapshot()
    controller.dispatch({ type: 'test-drive-editor' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, notice: 'Track is too short' })
    expect(controller.snapshot().currentTrack).toBe(incomplete.currentTrack)
    expect(race.snapshot().state).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('previews a phone-sized half circuit while retaining authored jump and publication validation', () => {
    const points = Array.from({ length: 25 }, (_, index): TrackPoint => {
      const angle = Math.PI * index / 24
      return { x: 130 * Math.cos(angle), y: 186 * Math.sin(angle), surface: 'street' }
    })
    const track: Track = { ...circuit, points, recoveryCheckpoints: [] }
    const geometry = new TrackGeometryService()
    const open = { ...track, routeKind: 'point-to-point' } satisfies Track
    const { path } = geometry.get(open)
    expect(path.totalLength).toBeGreaterThan(490)
    expect(validateTrack(open, path.totalLength, path).code).toBe('too-short')
    expect(prepareEditorTestDrive(track, preference, geometry)).toMatchObject({
      track: { routeKind: 'point-to-point', points, recoveryCheckpoints: [expect.any(Number)] },
      setup: { editorTestDrive: true, laps: 1 },
    })
    const unsafe = { ...track, points: points.map((point, index): TrackPoint => index === 0 ? { ...point, structure: 'jump' } : point) }
    expect(prepareEditorTestDrive(unsafe, preference, geometry)).toEqual({ error: expect.stringMatching(/jump/i) })
  })

  it('rolls back a published test drive if a listener fails to show it and allows retry', () => {
    const { controller, race, writes } = createFixture()
    drawStraightDraft(controller)
    const draft = controller.snapshot()
    const unsubscribe = race.subscribe(snapshot => {
      if (snapshot.setup?.editorTestDrive) throw new Error('Scene unavailable')
    })
    controller.dispatch({ type: 'test-drive-editor' })
    unsubscribe()
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', notice: 'Test drive could not start. Try again.' })
    expect(controller.snapshot().currentTrack).toBe(draft.currentTrack)
    expect(race.snapshot().state).toBeNull()

    controller.dispatch({ type: 'test-drive-editor' })
    controller.dispatch({ type: 'exit-editor-test-drive' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', notice: null })
    expect(controller.snapshot().currentTrack).toBe(draft.currentTrack)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })
})

function exerciseRetry(controller: AppController, race: RaceSession, game: PlaygroundRun, firstRunId: number | undefined) {
  const seconds = game.read().remaining
  race.advance(1.25, input)
  const moving = game.read()
  expect(moving.remaining).toBeLessThan(seconds)
  controller.dispatch({ type: 'pause-race' })
  race.advance(0.25, input)
  expect(controller.snapshot()).toMatchObject({ paused: true, overlay: { type: 'pause' } })
  expect(game.read()).toBe(moving)
  controller.dispatch({ type: 'resume-race' })
  race.advance(0.25, input)
  expect(game.read().remaining).toBeLessThan(moving.remaining)

  controller.dispatch({ type: 'pause-race' })
  controller.dispatch({ type: 'restart-race' })
  expect(race.snapshot().runId).not.toBe(firstRunId)
  expect(race.snapshot().setup?.playground?.read()).toMatchObject({ remaining: seconds, count: 0 })
  expect(controller.snapshot()).toMatchObject({ paused: false, overlay: { type: 'none' } })
}

describe('Playground test drive', () => {
  it('keeps the exact ordinary race step and never activates a game outside an editor preview', () => {
    const setup = { car: 'blue', difficulty: 'normal', laps: 1, mode: 'normal' } as const
    const playground: PlaygroundRun = { rules: starterLevel('time-bomb', 'grass').rules,
      step: vi.fn(stepRace), reset: vi.fn(), read: vi.fn() }
    expect(previewStep(setup, stepRace)).toBe(stepRace)
    expect(previewStep({ ...setup, playground }, stepRace)).toBe(stepRace)
    expect(previewStep({ ...setup, editorTestDrive: true }, stepRace)).toBe(stepRace)
    expect(playground.reset).not.toHaveBeenCalled()
    expect(playground.read).not.toHaveBeenCalled()
  })

  it('pauses, restarts and finishes a real timed attempt before restoring the draft and undo history', async () => {
    const { controller, race, writes, ghosts } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    const originalTreeCount = controller.snapshot().editor.trees.length
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 700, y: 900 } } })
    controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
    const draft = controller.snapshot()
    const level = starterLevel('time-bomb', 'grass')
    if (level.rules.kind !== 'time-bomb') throw new Error('Missing Time Bomb starter rules.')
    const { seconds, bonus } = level.rules
    const checkpoints = requireFixture(level.track.recoveryCheckpoints).length
    expect(checkpoints).toBeGreaterThan(0)
    const finishes: RaceResult[] = []
    race.subscribe(({ result }) => { if (result) finishes.push(result) })

    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    controller.dispatch({ type: 'test-drive-editor', playground: level })
    await vi.waitFor(() => expect(controller.snapshot().mode).toBe('race'))
    const firstRun = race.snapshot()
    const game = requireFixture(firstRun.setup?.playground)
    expect(requireFixture(firstRun.track).id).toBe(level.track.id)
    expect(game.read().remaining).toBe(seconds)
    expect(race.diagnosticsReport()).toBeNull()

    exerciseRetry(controller, race, game, firstRun.runId)

    for (let frame = 0; frame < 160 && race.snapshot().state; frame += 1) race.advance(0.125, input)
    expect(finishes).toEqual([expect.objectContaining({ outcome: 'finished', practiceOnly: true, newRecord: false,
      splits: Array.from({ length: checkpoints + 1 }, (_, index) => expect.objectContaining({ gate: index + 1 })) })])
    const playerTime = requireFixture(finishes[0]?.playerTime)
    const returned = controller.snapshot()
    expect(returned).toMatchObject({ mode: 'editor', paused: false, overlay: { type: 'editor-menu', section: 'playground',
      result: { outcome: 'complete', count: checkpoints } } })
    expect(game.read().remaining).toBeCloseTo(seconds + checkpoints * bonus - playerTime, 7)
    expect(returned.currentTrack).toBe(draft.currentTrack)
    expect(returned.editor).toBe(draft.editor)
    expect(returned.editorUi).toBe(draft.editorUi)
    expect(race.snapshot().state).toBeNull()

    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'editor', command: { type: 'undo' } })
    expect(controller.snapshot().editor.trees).toHaveLength(originalTreeCount)
    controller.dispatch({ type: 'test-drive-editor' })
    expect(requireFixture(race.snapshot().track).id).toBe(requireFixture(draft.currentTrack).id)
    expect(race.snapshot().setup?.playground).toBeUndefined()
    race.advance(1.25, input)
    expect(race.snapshot().telemetry.elapsed).toBeGreaterThan(0)
    expect(game.read().outcome).toBe('complete')
    controller.dispatch({ type: 'exit-editor-test-drive' })
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('holds an editor Time Bomb timeout on the bound scene until detonation completes', async () => {
    const { controller, race } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    controller.dispatch({ type: 'test-drive-editor', playground: shortFuseLevel() })
    await vi.waitFor(() => expect(controller.snapshot().mode).toBe('race'))
    const game = requireFixture(race.snapshot().setup?.playground)
    let finish: (() => void) | undefined
    let position: { x: number; y: number } | undefined
    const unbind = bindDetonation(game, (car, done) => { position = { x: car.x, y: car.y }; finish = done })
    try {
      timeOutPreview(race, game)
      expect(controller.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true, overlay: { type: 'none' } })
      expect(finish).toBeTypeOf('function')
      expect(position).toEqual({ x: expect.any(Number), y: expect.any(Number) })
      const remaining = game.read().remaining
      race.advance(0.5, parkedInput)
      expect(game.read()).toMatchObject({ outcome: 'timeout', remaining })
      expect(controller.snapshot().mode).toBe('race')

      finish?.()
      expect(controller.snapshot()).toMatchObject({ mode: 'editor', editorTestDrive: undefined,
        overlay: { type: 'editor-menu', section: 'playground', result: { outcome: 'timeout' } } })
      expect(race.snapshot().state).toBeNull()
      const returned = controller.snapshot()
      finish?.()
      expect(controller.snapshot()).toBe(returned)
    } finally { unbind() }
  })

  it('holds an Arcade Time Bomb timeout and ignores a detonation callback after restart', async () => {
    const { controller, race } = createFixture()
    const card: ArcadeCard = { kind: 'time-bomb', name: 'Short Fuse', revision: 'r-timeout' }
    const level = shortFuseLevel()
    controller.dispatch({ type: 'open-arcade', card })
    controller.dispatch({ type: 'play-arcade', card, level, car: 'red' })
    await vi.waitFor(() => expect(controller.snapshot()).toMatchObject({ mode: 'race', arcade: card }))
    const game = requireFixture(race.snapshot().setup?.playground)
    let finish: (() => void) | undefined
    const unbind = bindDetonation(game, (_car, done) => { finish = done })
    try {
      timeOutPreview(race, game)
      expect(controller.snapshot()).toMatchObject({ mode: 'race', arcade: card, overlay: { type: 'none' } })
      expect(finish).toBeTypeOf('function')
      const remaining = game.read().remaining
      race.advance(0.5, parkedInput)
      expect(game.read()).toMatchObject({ outcome: 'timeout', remaining })
      const finishedRunId = race.snapshot().runId

      controller.dispatch({ type: 'restart-race' })
      expect(race.snapshot().runId).not.toBe(finishedRunId)
      expect(game.read()).not.toHaveProperty('outcome')
      const restarted = controller.snapshot()
      finish?.()
      expect(controller.snapshot()).toBe(restarted)
      expect(controller.snapshot()).toMatchObject({ mode: 'race', arcade: card, overlay: { type: 'none' } })
      expect(race.snapshot().state?.phase).toBe('countdown')
    } finally { unbind() }
  })

  it('ignores an editor detonation callback after the preview is abandoned', async () => {
    const { controller, race } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    controller.dispatch({ type: 'test-drive-editor', playground: shortFuseLevel() })
    await vi.waitFor(() => expect(controller.snapshot().mode).toBe('race'))
    const game = requireFixture(race.snapshot().setup?.playground)
    let finish: (() => void) | undefined
    const unbind = bindDetonation(game, (_car, done) => { finish = done })
    try {
      timeOutPreview(race, game)
      controller.dispatch({ type: 'exit-editor-test-drive' })
      expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'editor-menu', section: 'playground',
        result: { outcome: 'timeout' } } })
      const abandoned = controller.snapshot()
      finish?.()
      expect(controller.snapshot()).toBe(abandoned)
    } finally { unbind() }
  })

  it('cancels a pending lazy launch when the editor menu closes and allows another attempt', async () => {
    const { controller, race, writes } = createFixture()
    controller.dispatch({ type: 'open-editor' })
    const draft = controller.snapshot()
    const level = starterLevel('coin-rush', 'grass')

    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    controller.dispatch({ type: 'test-drive-editor', playground: level })
    expect(race.snapshot().state).toBeNull()
    controller.dispatch({ type: 'close-overlay' })
    await vi.dynamicImportSettled()
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' } })
    expect(race.snapshot().state).toBeNull()

    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    controller.dispatch({ type: 'test-drive-editor', playground: level })
    await vi.waitFor(() => expect(race.snapshot().setup?.playground?.rules.kind).toBe('coin-rush'))
    controller.dispatch({ type: 'exit-editor-test-drive' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'editor-menu', section: 'playground' } })
    expect(controller.snapshot().editor).toBe(draft.editor)
    expect(controller.snapshot().currentTrack).toBe(draft.currentTrack)
    expect(race.snapshot().state).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('runs a published Arcade challenge as practice and returns Home with its result after retry', async () => {
    const { controller, race, writes, ghosts } = createFixture()
    const card: ArcadeCard = { kind: 'time-bomb', name: 'Sunday Sprint', revision: 'r1' }
    const level = starterLevel(card.kind, 'grass')
    controller.dispatch({ type: 'open-arcade', card })
    expect(controller.snapshot().overlay).toEqual({ type: 'arcade', card })
    controller.dispatch({ type: 'play-arcade', card, level, car: 'red' })
    await vi.waitFor(() => expect(controller.snapshot()).toMatchObject({ mode: 'race', arcade: card, overlay: { type: 'none' } }))
    expect(race.snapshot().setup).toMatchObject({ arcade: true, editorTestDrive: true, playground: { rules: level.rules } })
    expect(controller.snapshot().editorTestDrive).toBeUndefined()

    controller.dispatch({ type: 'pause-race' })
    const firstRun = race.snapshot().runId
    controller.dispatch({ type: 'restart-race' })
    expect(race.snapshot().runId).not.toBe(firstRun)
    expect(race.snapshot().setup).toMatchObject({ arcade: true, editorTestDrive: true })
    race.advance(1 / 60, input)
    const beforeReset = race.snapshot()
    race.resetPlayer()
    expect(race.snapshot()).toBe(beforeReset)

    for (let frame = 0; frame < 200 && race.snapshot().state; frame += 1) race.advance(0.125, input)
    expect(controller.snapshot()).toMatchObject({ mode: 'home', arcade: undefined, overlay: { type: 'arcade', card,
      result: { outcome: 'complete' }, proof: { version: 2, build: { car: 'red' }, controls: expect.any(Array) } } })
    expect(race.snapshot().state).toBeNull()

    controller.dispatch({ type: 'play-arcade', card, level, car: 'red' })
    await vi.waitFor(() => expect(controller.snapshot()).toMatchObject({ mode: 'race', arcade: card, overlay: { type: 'none' } }))
    expect(race.snapshot().setup?.playground?.read()).toMatchObject({ remaining: 20, count: 0 })
    expect(race.snapshot().setup?.playground?.read()).not.toHaveProperty('outcome')
    expect(handleAndroidBack(controller.snapshot(), command => controller.dispatch(command))).toBe(true)
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: true, overlay: { type: 'pause' } })
    controller.dispatch({ type: 'abandon-race' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', arcade: undefined, overlay: { type: 'arcade', card } })
    expect(controller.snapshot().overlay).not.toHaveProperty('result')
    expect(controller.snapshot().overlay).not.toHaveProperty('proof')
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('blocks a nonowner from opening the authoring section or directly launching its editor command', async () => {
    const { controller, race, writes } = createFixture(false)
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    controller.dispatch({ type: 'test-drive-editor', playground: starterLevel('coin-rush', 'grass') })
    await vi.dynamicImportSettled()
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' } })
    expect(race.snapshot().state).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })
})
