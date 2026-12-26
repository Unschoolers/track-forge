import { expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import type { Preferences, ScoreStore } from '@/application/ports/storage'
import type { CloudProgressPort, CupMutationResult } from '@/application/progression/cloudProgress'
import { RaceSession } from '@/application/race/raceSession'
import type { GhostStore } from '@/application/race/ghostReplay'
import { CUP_BOARDS, type SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint } from '@/domain/race/playerStatAllocation'
import type { WeeklyLeaderGhost } from '@/domain/race/weeklyCupGhost'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { BrowserCupRepository } from '@/infrastructure/storage/cupRepository'
import { waitForUpdate } from '../fixtures/waitForUpdate'

const preferences: Preferences = { car: 'red', difficulty: 'hard', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
  playerBuilds: { ...DEFAULT_PLAYER_BUILDS, red: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.red, 'speed', 'handling') } }
const scoreStore: ScoreStore = { forTrack: () => [], record: () => true, removeTrack: () => true }
const blankGhostStore: GhostStore = { load: () => null, record: () => true }
const stockRace = { mode: 'time-trial', difficulty: 'normal', laps: 1, gridPositions: [0, 1, 2, 3], car: 'red' }

function cupStore() {
  const record = new Map<string, string>()
  return new BrowserCupRepository({ get: key => record.get(key) ?? null, set: (key, value) => { record.set(key, value); return true },
    remove: key => record.delete(key) })
}

function connectedCloud(lookup: NonNullable<CloudProgressPort['fixedCupLeaderGhost']>): CloudProgressPort {
  const account = { userId: '123', progress: null }
  const accountRequest = async () => account
  return { fixedCupLeaderGhost: lookup, snapshot: () => account, signIn: accountRequest, refresh: accountRequest,
    initialize: accountRequest, equipOutfit: accountRequest, claim: accountRequest, paint: accountRequest, signOut: vi.fn() }
}

function setup(store: BrowserCupRepository, cloud?: CloudProgressPort, ghostStore?: GhostStore) {
  const geometry = new TrackGeometryService()
  const session = new RaceSession({ scoreStore, random: { next: () => 0.5 }, geometry, ...(ghostStore ? { ghostStore } : {}),
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    step: state => ({ state: { ...state, phase: 'finished', vehicles: state.vehicles.map(vehicle => ({ ...vehicle, finishedAt: 12.5 })) },
      events: [{ type: 'race-finished', reason: 'finished' }] }) })
  const controller = new AppController({ scoreStore, raceSession: session, geometry, cupStore: store,
    ...(cloud ? { cloudProgress: cloud } : {}),
    trackStore: { list: () => [], find: () => undefined, save: () => true, remove: () => true },
    preferencesStore: { load: () => preferences, save: () => true }, isOnline: () => Boolean(cloud) })
  onTestFinished(() => controller.destroy())
  return { controller, session }
}

function openFixedCup(controller: AppController, view: 'classic' | 'curated') {
  controller.dispatch({ type: 'open-cup' })
  controller.dispatch({ type: 'cup-navigate', view })
}

function finishRound(session: RaceSession) {
  const input = { throttle: 1, steering: 0, braking: false }
  session.advance(3.7, input)
  session.advance(0.02, input)
}

function leaderGhost(board: SoloFixedCupBoard): WeeklyLeaderGhost {
  const rounds = CUP_BOARDS[board].map((trackId, index) => ({ trackId, revision: 0, replay: {
    car: 'blue' as const, laps: 1 as const, time: 10 + index,
    conditions: { difficulty: 'normal' as const, lighting: 'day' as const, weather: 'clear' as const },
    frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 10 + index, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }],
  } }))
  return { name: 'Rival', timeMs: rounds.reduce((sum, round) => sum + round.replay.time * 1000, 0), rounds }
}

it('starts offline Classic with stock rules and an available personal ghost', () => {
  const store = cupStore()
  const baseReplay = leaderGhost('classic-v2').rounds[0]?.replay
  if (!baseReplay) throw new Error('Missing personal ghost fixture.')
  const { controller, session } = setup(store, undefined, { ...blankGhostStore, load: () => ({ ...baseReplay, car: 'red' }) })
  openFixedCup(controller, 'classic')
  controller.dispatch({ type: 'start-cup' })
  expect(session.snapshot().setup).toMatchObject({ ...stockRace, showBestGhost: true })
  expect(session.snapshot().setup).not.toHaveProperty('playerTuning')
  expect(session.snapshot().ghostTime).toBe(baseReplay.time)
  expect(session.snapshot().state?.vehicles).toHaveLength(1)
  expect(controller.snapshot().preferences.difficulty).toBe('hard')
  expect(store.load().checkpoint).toMatchObject({ fixedBoard: 'classic-v2', solo: true, leaderGhost: null })
})

it('pins the Curated rival across a reload and publishes recorded rounds under v2', async () => {
  const board = 'curated-v2'
  const leader = leaderGhost(board)
  const lookup = vi.fn(async () => leader)
  const publish = vi.fn(async (): Promise<CupMutationResult> => ({ accepted: true, action: 'publish' }))
  const cloud = { ...connectedCloud(lookup), publishCupResult: publish }
  const store = cupStore()
  const first = setup(store, cloud, blankGhostStore)
  openFixedCup(first.controller, 'curated')
  first.controller.dispatch({ type: 'start-cup' })
  first.controller.dispatch({ type: 'start-cup' })
  await waitForUpdate(() => expect(first.session.snapshot().setup).toMatchObject({ ...stockRace, weeklyGhostName: 'Rival' }))
  expect(lookup).toHaveBeenCalledExactlyOnceWith(board, expect.any(AbortSignal))
  finishRound(first.session)
  expect(store.load().checkpoint?.roundGhosts).toEqual([expect.objectContaining({ trackId: CUP_BOARDS[board][0] })])
  first.controller.dispatch({ type: 'go-home' })

  const resumed = setup(store, cloud, blankGhostStore)
  resumed.controller.dispatch({ type: 'resume-cup' })
  expect(resumed.session.snapshot().ghostTime).toBe(11)
  expect(lookup).toHaveBeenCalledOnce()
  finishRound(resumed.session)
  resumed.controller.dispatch({ type: 'next-cup-race' })
  expect(resumed.session.snapshot().track?.routeKind).toBe('point-to-point')
  finishRound(resumed.session)
  resumed.controller.dispatch({ type: 'next-cup-race' })
  await waitForUpdate(() => expect(store.load().lastCompletedPublished).toBe(true))
  expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ board, difficulty: 'normal' }), 'Player', expect.any(AbortSignal),
    CUP_BOARDS[board].map(trackId => expect.objectContaining({ trackId, replay: expect.objectContaining({ car: 'red', time: 12.5 }) })))
  expect(store.load()).toMatchObject({ bestPlacement: null, lastCompleted: { leaderGhost: null } })
  expect(store.load().lastCompleted?.roundGhosts).toBeUndefined()
})

it('cancels an exited Cup lookup and starts another Cup solo when no replay exists', async () => {
  let resolveFirst: (leader: WeeklyLeaderGhost) => void = vi.fn()
  const pending = new Promise<WeeklyLeaderGhost>(resolve => { resolveFirst = resolve })
  const lookup = vi.fn<NonNullable<CloudProgressPort['fixedCupLeaderGhost']>>().mockReturnValueOnce(pending).mockResolvedValue(null)
  const { controller, session } = setup(cupStore(), connectedCloud(lookup))
  openFixedCup(controller, 'classic')
  controller.dispatch({ type: 'start-cup' })
  controller.dispatch({ type: 'cup-navigate', view: 'curated' })
  expect(lookup.mock.calls[0]?.[1]?.aborted).toBe(true)
  controller.dispatch({ type: 'start-cup' })
  resolveFirst(leaderGhost('classic-v2'))
  await waitForUpdate(() => expect(controller.snapshot().cup?.fixedBoard).toBe('curated-v2'))
  expect(session.snapshot().state?.vehicles).toHaveLength(1)
  expect(session.snapshot().ghostTime).toBeUndefined()
})

it('publishes fixed Cup times when a round has no recording', async () => {
  const board = 'curated-v2'
  const store = cupStore()
  const publish = vi.fn(async (): Promise<CupMutationResult> => ({ accepted: true, action: 'publish' }))
  const cloud = { ...connectedCloud(async () => null), publishCupResult: publish }
  const { controller, session } = setup(store, cloud)
  openFixedCup(controller, 'curated')
  controller.dispatch({ type: 'start-cup' })
  await waitForUpdate(() => expect(controller.snapshot().cup?.fixedBoard).toBe(board))
  for (const trackId of CUP_BOARDS[board]) {
    expect(session.snapshot().track?.id).toBe(trackId)
    finishRound(session)
    controller.dispatch({ type: 'next-cup-race' })
  }
  await waitForUpdate(() => expect(store.load().lastCompletedPublished).toBe(true))
  expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ board }), 'Player', expect.any(AbortSignal))
})
